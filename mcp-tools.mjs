// The World Builder MCP tools, shared by the stdio server (mcp-server.mjs: Claude Desktop, Claude Code,
// Cursor…) and the HTTP endpoint inside the app server (/mcp: ChatGPT and other web AI apps).
// `call(cmd, args)` runs a command in the open World Builder tab and resolves with its result.
import { z } from "zod";
import { KINDS, CHARACTER_TYPES, POSES, CROWD_TYPES, ACTION_TYPES, LOCK_GROUPS, CAMERA_MOVES } from "./public/catalog.js";
import { SYSTEM, FORMAT } from "./public/prompt.js";
import { PLAN_RULES, PLAN_FORMAT } from "./public/planner.js";

export const SERVER_INFO = { name: "world-builder", version: "1.1.0" };
export const INSTRUCTIONS = "World Builder is a 3D previs studio open in the user's browser. Read world_format before writing scenes yourself. To turn a story into a storyboard: plan it yourself and call set_board_plan (best), or call plan_board to let the app's own engine plan it. Use render_shot / storyboard to see results, and check_scene to catch mistakes (floating or overlapping things, blocked cameras) after you build or move things. Locked items (the initial location is locked by default) cannot be moved or removed.";

export function registerTools(server, call) {
  const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
  const guard = (fn) => async (args) => {
    try { return await fn(args); } catch (e) { return { isError: true, content: [{ type: "text", text: e.message }] }; }
  };


  server.registerTool("get_scene", {
    title: "Get scene",
    description: "Return the whole 3D scene as JSON: environment, objects, characters, crowds, cameras, lights, timeline and locks. Coordinates are meters, y up, ground on XZ; rot_y in degrees (0 faces +Z).",
    inputSchema: {},
  }, guard(async () => text(await call("get_scene"))));

  server.registerTool("set_scene", {
    title: "Replace scene",
    description: "Replace the whole scene with a world JSON (same shape get_scene returns). Locked groups/items are kept as they are.",
    inputSchema: { world: z.record(z.string(), z.any()).describe("world JSON") },
  }, guard(async ({ world }) => text(await call("set_scene", { world }))));

  server.registerTool("build_world", {
    title: "Build with the app's AI",
    description: "Ask World Builder's own AI agent to build a new world or edit the current one from a description (uses the engine configured in the app).",
    inputSchema: { prompt: z.string(), edit: z.boolean().default(true).describe("true = change the current world, false = new world"), detail: z.enum(["quick", "detailed"]).default("quick") },
  }, guard(async (a) => text(await call("build_world", a))));

  server.registerTool("add_object", {
    title: "Add object / prop",
    description: "Place a set piece or prop. Composite kinds use sx/sy/sz as a scale multiplier (1 = natural size); room, wall, box, sphere, cylinder, cone, torus, road, bridge, fence use real meters.",
    inputSchema: {
      kind: z.enum(KINDS), x: z.number(), z: z.number(), y: z.number().default(0).describe("height above the ground"),
      rot_y: z.number().default(0), sx: z.number().default(1), sy: z.number().default(1), sz: z.number().default(1),
      color: z.string().optional(), label: z.string().optional(),
    },
  }, guard(async (a) => text(await call("add_item", { list: "objects", entry: { ...a, color: a.color || null, label: a.label || null } }))));

  server.registerTool("add_character", {
    title: "Add character",
    description: "Add a mannequin character. rot_y in degrees (0 faces +Z), or pass face = another character's name to turn toward them. To seat someone use the chair's x, z and rot_y with pose 'sit'.",
    inputSchema: { name: z.string(), type: z.enum(CHARACTER_TYPES).default("man"), x: z.number(), z: z.number(), rot_y: z.number().default(0), face: z.string().optional().describe("name of a character to face"), pose: z.enum(POSES).default("stand"), color: z.string().optional() },
  }, guard(async ({ face, ...a }) => text(await call("add_item", { list: "characters", entry: { ...a, color: a.color || null, show_label: true }, face }))));

  server.registerTool("add_crowd", {
    title: "Add crowd",
    description: "Add a crowd of extras: standing, walking (animated in video), seated (rows with seats), conversation clusters, rally, queue or mixed.",
    inputSchema: {
      type: z.enum(CROWD_TYPES), count: z.number().int().min(1).max(300), cx: z.number().default(0).describe("crowd centre x"), cz: z.number().default(0).describe("crowd centre z"), radius: z.number().default(6),
      face_x: z.number().optional(), face_z: z.number().optional(), palette: z.enum(["muted", "vivid", "mono"]).default("muted"), name: z.string().optional(),
    },
  }, guard(async (a) => text(await call("add_item", { list: "crowds", entry: { ...a, face_x: a.face_x ?? null, face_z: a.face_z ?? null, seed: Math.floor(Math.random() * 1e6), with_seats: true } }))));

  server.registerTool("add_light", {
    title: "Add light",
    description: "Add a point or spot light. y is height above ground. Spots aim at look_at (a character name) or at tx/ty/tz.",
    inputSchema: {
      type: z.enum(["point", "spot"]).default("point"), name: z.string().optional(), x: z.number(), y: z.number().default(2.5), z: z.number(),
      intensity: z.number().default(2), color: z.string().default("#ffd9a8"), distance: z.number().default(12),
      look_at: z.string().optional(), tx: z.number().optional(), ty: z.number().optional(), tz: z.number().optional(), angle: z.number().default(30), cast_shadow: z.boolean().default(false),
    },
  }, guard(async (a) => text(await call("add_item", { list: "lights", entry: { ...a, look_at: a.look_at || null, tx: a.tx ?? a.x, ty: a.ty ?? 0, tz: a.tz ?? a.z, penumbra: 0.5 } }))));

  server.registerTool("add_camera", {
    title: "Add shot camera",
    description: "Add a shot camera from a preset framed on the characters (front_wide, front_medium, front_close, ots_a, ots_b, side_follow, side_close, back_medium, top_wide, high_45, low_angle, current) or with an explicit position and target.",
    inputSchema: {
      preset: z.enum(["front_wide", "front_medium", "front_close", "ots_a", "ots_b", "side_follow", "side_close", "back_medium", "top_wide", "high_45", "low_angle", "current"]).optional(),
      subject: z.string().optional().describe("character name for presets that frame one person"),
      name: z.string().optional(), x: z.number().optional(), y: z.number().optional(), z: z.number().optional(),
      look_at: z.string().optional(), tx: z.number().optional(), ty: z.number().optional(), tz: z.number().optional(), focal_mm: z.number().optional(),
    },
  }, guard(async (a) => text(await call("add_camera", a))));

  server.registerTool("update_item", {
    title: "Change an item",
    description: "Change fields of an existing item. list = objects | characters | crowds | cameras | lights; identify it by name (characters, crowds, cameras, lights) or index.",
    inputSchema: { list: z.enum(["objects", "characters", "crowds", "cameras", "lights"]), name: z.string().optional(), index: z.number().int().optional(), changes: z.record(z.string(), z.any()) },
  }, guard(async (a) => text(await call("update_item", a))));

  server.registerTool("remove_item", {
    title: "Remove an item",
    description: "Delete an item by list and name or index.",
    inputSchema: { list: z.enum(["objects", "characters", "crowds", "cameras", "lights"]), name: z.string().optional(), index: z.number().int().optional() },
  }, guard(async (a) => text(await call("remove_item", a))));

  server.registerTool("animate_character", {
    title: "Animate a character",
    description: `Set a character's action track for video (seconds on a shared timeline). Action types: ${ACTION_TYPES.join(", ")}. walk_to/run_to need x, z; turn_to needs angle; face needs target (character name); sit_down needs the seat's x, z.`,
    inputSchema: {
      name: z.string(),
      actions: z.array(z.object({ type: z.enum(ACTION_TYPES), start: z.number(), dur: z.number(), x: z.number().optional(), z: z.number().optional(), target: z.string().optional(), angle: z.number().optional() })),
    },
  }, guard(async (a) => text(await call("update_item", { list: "characters", name: a.name, changes: { actions: a.actions } }))));

  server.registerTool("set_lock", {
    title: "Lock or unlock",
    description: `Lock a group (${LOCK_GROUPS.join(", ")}, or "all") or one item IN PLACE: it can't be moved or removed (by people or AI edits) but can still be recolored, resized or turned. "set" = the location (rooms, walls, buildings; locked by default), "env" = sky, sun and ambient light.`,
    inputSchema: { group: z.string().optional(), list: z.enum(["objects", "characters", "crowds", "cameras", "lights"]).optional(), name: z.string().optional(), index: z.number().int().optional(), locked: z.boolean() },
  }, guard(async (a) => text(await call("set_lock", a))));

  server.registerTool("check_scene", {
    title: "Scene check (QC)",
    description: "Run the QC agent on the 3D scene: finds floating or sunk objects, overlapping furniture, things poking through walls, people standing inside props or sitting on air, gaps between walls, cameras blocked by walls, dark night scenes. Pass fix:true to apply every safe automatic fix first. Returns what is still wrong.",
    inputSchema: { fix: z.boolean().optional() },
    annotations: { readOnlyHint: false },
  }, guard(async (a) => text(await call("check_scene", a))));

  server.registerTool("list_shots", {
    title: "Describe shots",
    description: "For every shot camera: shot type, lens and FOV, camera height/tilt, who is in frame (position, facing, pose), key light direction, visible set dressing, and a ready image-model prompt.",
    inputSchema: {},
  }, guard(async () => text(await call("list_shots"))));

  server.registerTool("render_shot", {
    title: "Render a shot",
    description: "Render one shot camera (by name or index) to a PNG and return the image.",
    inputSchema: { camera: z.union([z.string(), z.number().int()]).default(0), height: z.number().int().min(240).max(1440).default(720), labels: z.boolean().default(false) },
  }, guard(async (a) => {
    const r = await call("render_shot", a);
    return { content: [{ type: "image", data: r.png, mimeType: "image/png" }, { type: "text", text: `${r.name} · ${r.width}x${r.height}` }] };
  }));

  server.registerTool("plan_board", {
    title: "Plan a storyboard from a story",
    description: "Give a story, a script, a scene description or a one-line prompt (English or Hinglish). World Builder's AI plans the scenes and a shot list (shot size, angle, viewpoint, composition, lighting, camera move per frame), builds each 3D set, frames every shot with real cameras and renders the board. Returns the plan; call storyboard for the image.",
    inputSchema: { text: z.string(), frames: z.number().int().min(0).max(24).default(0).describe("0 = as many as the story needs"), aspect: z.enum(["16:9", "2.39:1", "4:3", "1:1", "9:16"]).default("16:9") },
  }, guard(async (a) => text(await call("plan_board", a))));

  server.registerTool("storyboard", {
    title: "Storyboard image",
    description: "The current Quick Board as one annotated storyboard PNG (frame number, shot, beat, dialogue).",
    inputSchema: {},
  }, guard(async () => {
    const r = await call("storyboard");
    return { content: [{ type: "image", data: r.png, mimeType: "image/png" }, { type: "text", text: `${r.frames} frames` }] };
  }));

  server.registerTool("render_board", {
    title: "Render shot board",
    description: "Render every shot camera side by side (a storyboard / angle board) and return the image.",
    inputSchema: {},
  }, guard(async () => {
    const r = await call("render_board");
    return { content: [{ type: "image", data: r.png, mimeType: "image/png" }, { type: "text", text: `${r.shots} shots` }] };
  }));

  server.registerTool("world_format", {
    title: "World JSON format and rules",
    description: "How World Builder scenes are written: coordinates, every object kind, characters, crowds, cameras, lights and the full JSON shape that set_scene accepts. Read this before building a scene yourself.",
    inputSchema: {},
  }, guard(async () => text(`${SYSTEM}\n\n${FORMAT.replace("{KINDS}", KINDS.join(", ")).replace("{POSES}", POSES.join(", ")).replace("{MOVES}", CAMERA_MOVES.join(", "))}`)));

  server.registerTool("set_board_plan", {
    title: "Build a storyboard from your plan",
    description: "Give World Builder a board plan you wrote (scenes + shot list). It builds each scene's 3D set (from scene.world if you include a full world JSON, else with the app's own builder from scene.location), applies each scene's lighting look, frames every shot with real cameras and renders the board. Ids for size/angle/view/comp/light/move are listed in board_plan_format. Then call storyboard to see it.",
    inputSchema: {
      plan: z.record(z.string(), z.any()).describe("{ title, logline, style:{genre,mood,palette}, scenes:[{title, location, time, light, characters:[{name,type,look}], blocking, image:null, world?: <world JSON as in world_format>}], frames:[{scene, beat, size, angle, view, subject, other, comp, light, move, lens_mm, poses, dialogue, seconds}] }"),
      aspect: z.enum(["16:9", "2.39:1", "4:3", "1:1", "9:16"]).default("16:9"),
    },
  }, guard(async (a) => text(await call("set_board_plan", a))));

  server.registerTool("board_plan_format", {
    title: "Board plan format and shot library ids",
    description: "The rules and JSON shape for set_board_plan, with every shot size, angle, viewpoint, composition, lighting setup and camera move id.",
    inputSchema: {},
  }, guard(async () => text(`${PLAN_RULES.replace("FRAME_COUNT", "as many frames as the story needs")}\n\n${PLAN_FORMAT}\n\nA scene may also carry "world": a full world JSON (see world_format) to use as its set.`)));
}
