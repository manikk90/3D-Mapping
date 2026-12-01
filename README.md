# World Builder: a previs studio (text or photo → 3D set → shots → video)

Describe a place in English or Hinglish, or drop a location photo. An AI agent turns it into a 3D blockout: room or terrain, furniture, props, sky and lighting. Then you block characters and crowds, light the scene, frame shots, export reference packs for image/video models, and animate it into a video.

## Run

```bash
npm install
```

```bash
ANTHROPIC_API_KEY=sk-ant-... npm start
```

Open http://localhost:5173

No Claude key? Open **⚙ AI & MCP** on the main menu and point it at a local model (Ollama, LM Studio…), or use the **offline demo**, a keyword generator that still runs the whole workflow (dining room, street, forest, island, castle, studio; "two people talking at a table" seats two characters).

Optional env: `MODEL` (default `claude-opus-5-5`; Sonnet 5.5 and Haiku 5.5 can also be picked in the UI), `EFFORT` (`low|medium|high`, default `medium`; Detailed builds always use `high`), `PORT`.

## Main menu: three modes

The 🏠 menu (`Alt+M`) shows the three modes, your recent projects (auto-saved in the browser with thumbnails; duplicate or delete them) and templates. Every mode and tool shows a short tip the first time you open it (turn tips off in ⚙).

| Mode | Use it for |
|---|---|
| ⚡ **Quick Board** (`Alt+1`) | Type a scene or attach a photo, tick the angles (wide master, two-shot, OTS A/B, close-ups, high/low angle, top down, profile, from behind, or an 8-angle turnaround) and press **Generate board**. You get the whole angle board in one go. Re-roll or remove single frames, open a frame in the Pre-visualizer, export the board PNG or a shot pack, or **Send to Video** (cuts every 3 s). |
| 🎬 **Pre-visualizer** (`Alt+2`) | The full editor: set, characters, crowds, props, lights, cameras, part editing, shot packs. Everything except video rendering. |
| 🎞 **Video Render** (`Alt+3`) | A timeline: give characters actions (walk to, run to, sit down, stand up, turn, face someone, talk, wave, point…), keyframe cameras (`K`), cut between cameras, play it back (`Space`) and render a WebM. |

## AI engine (⚙ AI & MCP)

| Engine | Where |
|---|---|
| **Claude API** | Local app with `ANTHROPIC_API_KEY` set. Image → scene, free-form edits, Detailed builds. |
| **Local or other model** | Any OpenAI-compatible endpoint, proxied by the local server. Ollama: endpoint `http://localhost:11434/v1`, model e.g. `qwen2.5:14b`. LM Studio: `http://localhost:1234/v1`. **Test connection** checks it. Big scenes need a capable model (roughly 14B+ with JSON output). |
| **Claude on claude.ai** | The published Artifact: runs on the viewer's own Claude account, no key. |
| **Offline demo** | Keyword templates, no AI. |

**Build mode** (in the chat bar and the board panel): **⚡ Quick** makes a fast blockout with flat shading. **▦ Detailed** asks the agent for bespoke parts on every model, more set dressing and practical lights, with smooth shading.

## MCP: let another AI app drive World Builder

`mcp-server.mjs` is an MCP server. Claude Desktop, Claude Code, Cursor or a local-model app can read the scene, build or edit it, add objects / characters / crowds / lights / cameras, animate characters, lock things and render shots back as images. It drives the World Builder tab open in your browser through the local server, so you watch the changes live and `Ctrl+Z` undoes them.

1. `npm start` and keep http://localhost:5173 open.
2. Claude Code:

```bash
claude mcp add world-builder -- node /path/to/world-builder/mcp-server.mjs
```

3. Claude Desktop / Cursor / other clients, MCP config:

```json
{
  "mcpServers": {
    "world-builder": {
      "command": "node",
      "args": ["/path/to/world-builder/mcp-server.mjs"],
      "env": { "WB_URL": "http://localhost:5173" }
    }
  }
}
```

Tools: `get_scene`, `set_scene`, `build_world`, `add_object`, `add_character` (with `face` to turn toward someone), `add_crowd`, `add_light`, `add_camera` (presets or explicit), `update_item`, `remove_item`, `animate_character`, `set_lock`, `list_shots` (shot type, lens, who is in frame, key light, ready prompt), `render_shot` (PNG), `render_board` (PNG). Locked items refuse edits from MCP too.

MCP needs the local app; the claude.ai Artifact can't run it.

## Open it on claude.ai (no API key)

```bash
npm run artifact
```

This builds `dist-artifact/`, the same app shaped as a claude.ai Artifact. Published there, the agent runs on the viewer's own Claude account (the page asks once for permission), photos go to Claude for image-to-scene, and files save through Claude's download prompt. The GLB is zipped there, because Artifacts can't save `.glb` directly.

## Previs workflow (location plate → blocking → shots)

1. **Location plate se scene:** attach / paste / drag a photo and send. The agent rebuilds the room: walls, tiled floor, furniture, windows, props and the lighting mood.
2. **People tab:** add Man / Woman / Youth / Child mannequins (auto-named Man_1…, color-coded, labelled; rename in the inspector), or a **crowd**: standing, walking (animated in video), seated audience (with seats), conversation clusters, rally, queue or mixed. Set count, area, palette and facing; shuffle; "Make individuals editable" turns a crowd into separate characters.
3. **Drag & drop:** drag any object, prop, character, crowd or light card from the library onto the canvas. It lands on the floor or tabletop under the cursor; drop a character on a chair and it sits.
4. **Pose by chat:** "make the characters sit on the chairs facing each other as if they are talking and dining". Poses: stand, sit, walk, talk, wave, point, crouch, lie. ✏ Pose joints bends shoulders, elbows, hips, knees, torso and head.
5. **Cameras tab:** shot presets (Current view, Front wide/medium/close-up, OTS on A/B, Side follow/close, Back medium, Top wide, 45° high, Low angle). Two-character presets keep every camera on one side of the action line (180° rule).
6. **Camera inspector:** focal length (mm), aspect ratio (16:9, 2.39:1, 4:3, 1:1, 9:16), look-at a character or a free point, position, and a live preview. **Enter camera view** (`0`) looks through it; drag to reframe, scroll to dolly.
7. **Camera moves:** static, dolly in/out, orbit left/right, pan left/right, crane up/down, with a duration. ▶ Play previews it.
8. **Place & move anything:** point at an item to select it (hover-select, `H`), drag it over floors and tabletops, `Shift`+drag for height. While placing: scroll or `[` `]` to turn, click to drop, `Shift`+click to drop another. A compass dial sets direction; "Face camera" / "Face <name>" turn characters. Grid snap: `N`.
9. **Edit any part:** double-click a model (or `Enter`). Click any piece and move / rotate / scale it with the gizmo (`G`/`Y`/`U`), type exact values, recolor, duplicate, delete, or add new pieces (box, sphere, cylinder, cone, ring, wedge). Deleted parts can be restored.
10. **Lights:** edit the sun (direction, height, intensity, color, shadows) and ambient light; add point and spot lights (`L` / `Shift+L`), set intensity, color, range, cone angle, softness, aim and shadows. "Three-point lighting" adds key, fill and rim on the selected character.
11. **🔒 Locks:** the lock button locks everything or one group (world, props, characters, crowds, lights, cameras); `Ctrl+L` locks the selection, `Ctrl+Shift+L` everything. Locked things can't be selected, dragged or changed by chat, the AI agent or MCP.
12. **Render:** Image (720p/1080p/4K PNG), Video (WebM of a camera move) or Shot sheet.
13. **Shot pack for AI models (Export → Shot pack):** a ZIP with, per shot, the render, depth map, normal map, segmentation mask, OpenPose skeleton (PNG + JSON), `shot.json` (lens, FOV, camera height/tilt/heading, who is in frame and where, facing, key-light direction relative to camera, practicals, set dressing) and `prompt.txt` (prompt + negative prompt; "✨ Improve with Claude" rewrites it). Plus shot sheet, `prompts.txt`, `scene.json` and a README.

Also: command palette (`Ctrl+K`) for every action, scattered trees/rocks that can be made individually editable, a scene panel (sky, background, fog, brightness, labels/grid), outliner, undo/redo, auto-save.

## Shortcuts (rebindable)

`?` (or ⌨ on the top bar) lists every shortcut grouped by what it does; click one and press a new key to rebind it (conflicts are flagged, reset per key or all). Shortcuts only fire where they make sense: video keys only in Video mode, transform keys only with something selected.

| Group | Default keys |
|---|---|
| General | `Ctrl+K` palette · `?` shortcuts · `Alt+M` menu · `Alt+1/2/3` modes · `H` hover-select · `Esc` back out |
| Edit | `Ctrl+Z` / `Ctrl+Shift+Z` · `Ctrl+D` duplicate · `Del` · `Ctrl+C` / `Ctrl+V` · `Ctrl+L` lock · `Ctrl+Shift+L` lock all · `Enter` edit parts |
| Transform | `G` `Y` `U` gizmo · arrows nudge (`Shift` 1 m, `Alt` 1 cm) · `PgUp`/`PgDn` height · `[` `]` turn · `End` drop · `N` snap |
| View | `Z` frame · `F` fly/orbit · `1` reset · `2` iso · `3` top · `4` walk |
| Cameras / add | `V` camera from my view · `0` look through · `L` point light · `Shift+L` spot · `P` character |
| Video | `Space` play · `K` camera key · `,` `.` step ¼ s · `Home` start |

Orbit view: left-drag rotate, right-drag pan, scroll zoom, `WASD` move, `Q`/`E` down/up. Fly (`F`): click to lock the mouse, `WASD`, `Space`/`C` up/down, `Shift` fast, `Esc` release.

## Export
- **GLB**: opens in Blender, Unity, Unreal, or any glTF viewer.
- **JSON**: the full world (set, characters, crowds, cameras, lights, timeline, locks). Load it back later.
- **PNG / WebM / shot sheet / board PNG / shot pack ZIP**.

## How it works
- `schema.mjs`: the world format (Zod), enforced with structured outputs on the Claude API.
- `server.mjs`: Claude API and OpenAI-compatible engines, the image-prompt writer, and the MCP bridge (SSE to the open tab).
- `mcp-server.mjs`: the MCP server (stdio) that calls the bridge.
- `public/app.js`: editor core (selection, placing, drag & drop, locks, keymap, inspector, chat, undo, projects).
- `public/home.js` menu and ⚙ settings · `board.js` Quick Board · `video.js` + `anim.js` timeline and actions · `crowd.js` crowds.
- `public/world.js` + `props.js` + `parts.js`: environment, assets, part editing · `characters.js` posable mannequins with walk/run gaits.
- `public/cameras.js` lens math, presets with the 180° rule, moves · `lights.js` · `render.js` stills/WebM/sheets · `export-pack.js` shot packs.
- `public/agent.js`: picks the engine (claude.ai, server, custom, offline) · `offline.js` offline generator · `keymap.js`, `palette.js`, `toast.js`, `projects.js`, `bridge.js`.

Asset kinds: interior (table, chair, sofa, bed, shelf, cabinet, door, window, candle, plate, bottle, rug, plant, floor_lamp, tv, room), outdoor (tree, pine, palm, bush, rock, mountain, cloud, house, hut, tower, skyscraper, lamp, car, water, crystal), and shapes (box, sphere, cylinder, cone, torus, wall, fence, road, bridge). The agent builds anything else from primitives.
