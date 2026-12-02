import { z } from "zod";

import { KINDS, CHARACTER_TYPES, POSES, ASPECT_KEYS as ASPECTS, CAMERA_MOVES, CROWD_TYPES, ACTION_TYPES, PART_SHAPE_NAMES } from "./public/catalog.js";
export { KINDS } from "./public/catalog.js";

const Hex = z.string().describe("hex color like #88aa44");

const Part = z.object({
  shape: z.enum(PART_SHAPE_NAMES),
  p: z.array(z.number()).describe("[x,y,z] position in the object's local space, meters before the object's scale"),
  r: z.array(z.number()).describe("[x,y,z] rotation in degrees"),
  s: z.array(z.number()).describe("[x,y,z] size in meters (unit shapes are 1 m)"),
  color: Hex,
});
const SceneObject = z.object({
  kind: z.enum(KINDS),
  x: z.number(),
  y: z.number().describe("height ABOVE the terrain/floor at (x,z); 0 = standing on the ground"),
  z: z.number(),
  sx: z.number(),
  sy: z.number(),
  sz: z.number(),
  rot_y: z.number().describe("yaw in degrees"),
  color: Hex.nullable().describe("main color override, null = default for this kind"),
  label: z.string().nullable(),
  extra_parts: z.array(Part).nullable().describe("DETAILED mode only: extra pieces that refine this object (trim, handles, books, curtains). null in quick mode"),
});

const Scatter = z.object({
  kind: z.enum(KINDS),
  count: z.number().int().describe("1-300"),
  cx: z.number(),
  cz: z.number(),
  radius: z.number(),
  min_scale: z.number(),
  max_scale: z.number(),
  color: Hex.nullable(),
});

const Light = z.object({
  name: z.string().nullable(),
  type: z.enum(["point", "spot"]),
  x: z.number(), y: z.number().describe("height above ground"), z: z.number(),
  color: Hex,
  intensity: z.number().describe("0-10, 1 = a bright household lamp"),
  distance: z.number().describe("range in meters"),
  look_at: z.string().nullable().describe("spot only: character name to aim at, or null to use tx/ty/tz"),
  tx: z.number(), ty: z.number(), tz: z.number(),
  angle: z.number().describe("spot only: cone angle in degrees, 5-80"),
  penumbra: z.number().describe("spot only: edge softness 0-1"),
  cast_shadow: z.boolean(),
});
const Sun = z.object({
  azimuth: z.number().describe("degrees; 0 = sun shines from +Z toward -Z, 90 = from +X"),
  elevation: z.number().describe("degrees above the horizon, 0-90"),
  intensity: z.number(), color: Hex, shadows: z.boolean(),
}).nullable().describe("null = automatic for the sky preset");
const Ambient = z.object({ intensity: z.number(), sky: Hex, ground: Hex }).nullable().describe("null = automatic");

const Character = z.object({
  name: z.string().describe("display name, e.g. Viktor"),
  type: z.enum(CHARACTER_TYPES),
  x: z.number(),
  z: z.number(),
  rot_y: z.number().describe("facing in degrees; 0 faces +Z, 90 faces +X, 180 faces -Z"),
  pose: z.enum(POSES),
  color: Hex.nullable().describe("mannequin color, null = auto"),
  show_label: z.boolean(),
  actions: z.array(z.object({
    type: z.enum(ACTION_TYPES),
    start: z.number().describe("seconds from the start of the timeline"),
    dur: z.number().describe("seconds"),
    x: z.number().nullable(), z: z.number().nullable().describe("walk_to / run_to destination"),
    target: z.string().nullable().describe("face: character name; sit_down: null (sits on the nearest seat at x,z)"),
    angle: z.number().nullable().describe("turn_to: facing in degrees"),
  })).nullable().describe("animation for video; null when not animating"),
});
const Crowd = z.object({
  name: z.string(), type: z.enum(CROWD_TYPES), count: z.number().int().describe("1-300"),
  cx: z.number(), cz: z.number(), radius: z.number(),
  face_x: z.number().nullable(), face_z: z.number().nullable().describe("point the crowd faces (stage, speaker), null = natural/random"),
  seed: z.number().int(), palette: z.enum(["muted", "vivid", "mono"]), with_seats: z.boolean(),
});

const ShotCamera = z.object({
  name: z.string().describe("e.g. 'Wide 1', 'OTS on Viktor'"),
  x: z.number(), y: z.number().describe("height above ground"), z: z.number(),
  look_at: z.string().nullable().describe("character name to aim at (its head), or null to use tx/ty/tz"),
  tx: z.number(), ty: z.number(), tz: z.number(),
  focal_mm: z.number().describe("lens focal length, 14-135"),
  aspect: z.enum(ASPECTS),
  move: z.enum(CAMERA_MOVES),
  move_seconds: z.number(),
  keys: z.array(z.object({ t: z.number(), x: z.number(), y: z.number(), z: z.number(), tx: z.number(), ty: z.number(), tz: z.number(), focal: z.number() })).nullable()
    .describe("camera keyframes for video (time in seconds); null = static camera or the move preset"),
});

export const WorldSchema = z.object({
  title: z.string(),
  summary: z.string().describe("1-2 sentences on what was built or changed"),
  environment: z.object({
    sky: z.enum(["day", "sunset", "night", "overcast", "dawn", "alien"]),
    background: Hex.nullable().describe("solid background color instead of the sky (studio look), null = sky"),
    fog: z.number().describe("0 = none, 1 = very thick"),
    ground: z.enum(["grass", "sand", "snow", "rock", "dirt", "asphalt", "lava", "studio", "none"]),
    ground_color: Hex.nullable(),
    size: z.number().describe("side length of the square world in meters, 20-600"),
    hilliness: z.number().describe("0 = flat, 1 = very hilly"),
    terrain_shape: z.enum(["open", "island", "valley"]).describe("open = plain landscape; island = land in the middle, sea at the edges; valley = edges rise into ridges around a low center"),
    seed: z.number().int(),
    water_level: z.number().nullable().describe("absolute y of a global water plane, null = no water"),
    detail: z.enum(["quick", "detailed"]),
    sun: Sun,
    ambient: Ambient,
  }),
  objects: z.array(SceneObject),
  scatter: z.array(Scatter),
  characters: z.array(Character),
  crowds: z.array(Crowd),
  cameras: z.array(ShotCamera),
  lights: z.array(Light),
  timeline: z.object({
    duration: z.number().nullable(),
    cuts: z.array(z.object({ t: z.number(), camera: z.string() })).describe("which camera is live from time t (an edit list)"),
  }).nullable(),
  camera: z.object({
    x: z.number(), y: z.number(), z: z.number(),
    tx: z.number(), ty: z.number(), tz: z.number(),
  }),
});

// Fill fields that older saved worlds (or the offline generator) may not have.
export function normalizeWorld(w) {
  w.characters ||= [];
  w.cameras ||= [];
  w.lights ||= [];
  w.scatter ||= [];
  w.objects ||= [];
  w.environment.background ??= null;
  w.environment.terrain_shape ||= "open";
  return w;
}

// ---------- board plan (story / prompt / images → scenes + shot list) ----------
import { LIB } from "./public/shotlib.js";
const libIds = (cat) => LIB[cat].map((e) => e.id);
export const PlanSchema = z.object({
  title: z.string(),
  logline: z.string(),
  style: z.object({ genre: z.string(), mood: z.string(), palette: z.string() }),
  scenes: z.array(z.object({
    title: z.string(),
    location: z.string().describe("complete brief for the 3D set builder: place, interior/exterior, era, set pieces and arrangement, time, weather"),
    time: z.enum(["day", "night", "sunset", "dawn", "overcast", "interior"]),
    light: z.enum(libIds("light")),
    characters: z.array(z.object({ name: z.string(), type: z.enum(CHARACTER_TYPES), look: z.string() })),
    blocking: z.string(),
    image: z.number().int().nullable().describe("index of the attached image that shows this location, or null"),
  })),
  frames: z.array(z.object({
    scene: z.number().int(),
    beat: z.string(),
    size: z.enum(libIds("size")),
    angle: z.enum(libIds("angle")),
    view: z.enum(libIds("view")),
    subject: z.string().nullable(),
    other: z.string().nullable(),
    comp: z.enum(libIds("comp")),
    light: z.enum(libIds("light")).nullable(),
    move: z.enum(libIds("move")),
    lens_mm: z.number().nullable(),
    poses: z.array(z.object({ name: z.string(), pose: z.enum(POSES) })).nullable(),
    dialogue: z.string().nullable(),
    seconds: z.number(),
  })),
});


// AI scene review (🩺 Scene check → Ask AI)
export const ReviewSchema = z.object({
  suggestions: z.array(z.object({
    title: z.string(),
    detail: z.string(),
    severity: z.enum(["high", "med", "low"]),
    items: z.array(z.string()),
  })),
});
