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

No Claude key? Open **⚙ AI & MCP** and pick **ChatGPT (your ChatGPT plan)** → **Continue with ChatGPT**: sign in with your ChatGPT account and World Builder runs on your Go, Plus, Pro or Business plan, no API key. Or point it at a local model (Ollama, LM Studio…), or use the **offline demo**, a keyword generator that still runs the whole workflow (dining room, street, forest, island, castle, studio; "two people talking at a table" seats two characters).

Optional env: `MODEL` (default `claude-opus-5-5`; Sonnet 5.5 and Haiku 5.5 can also be picked in the UI), `EFFORT` (`low|medium|high`, default `medium`; Detailed builds always use `high`), `PORT` (default 5173), `HOST` (default `127.0.0.1`: the server only listens on this computer; set `HOST=0.0.0.0` only if you really want other devices on your network to reach it).

### Tests

```bash
npx playwright install chromium
```

```bash
npm test
```

`tests/e2e.cjs` starts the server on port 5299 and drives the editor in headless Chromium: templates load and pass the scene check, precise dragging, the locked set, Option/Cmd/Space navigation, magnetic snap, scene-check fixes, undo, project switching during a build, info labels and panels, and the server's guards against other websites. `npm test -- magnet` runs only the tests whose name contains "magnet".

## Main menu: three modes

The 🏠 menu (`Alt+M`) shows the three modes, your recent projects (auto-saved in the browser with thumbnails; duplicate them or move them to the 🗑 Trash), templates, and ⬇ Backup. Every mode and tool shows a short tip the first time you open it (turn tips off in ⚙).

| Mode | Use it for |
|---|---|
| ⚡ **Quick Board** (`Alt+1`) | Plan a whole storyboard in one go, from a story or from the current scene (see below). Every frame is a real camera you can open in the Pre-visualizer; export an annotated storyboard PNG, a shot-list CSV, a shot pack, or **Send to Video**. |
| 🎬 **Pre-visualizer** (`Alt+2`) | The full editor: set, characters, crowds, props, lights, cameras, part editing, shot packs. Everything except video rendering. |
| 🎞 **Video Render** (`Alt+3`) | A timeline: give characters actions (walk to, run to, sit down, stand up, turn, face someone, talk, wave, point…), keyframe cameras (`K`), cut between cameras, play it back (`Space`) and render a WebM. |

## 🗂 Project tabs

Open projects sit as tabs under the top bar, like a browser:
- **＋** opens a blank project, a new Quick Board, a template, or any saved project (searchable).
- Click a tab to switch. Each open project keeps its camera view and undo history, and the one you leave is saved first.
- Double-click the active tab to rename it, drag tabs to reorder, and ✕ or middle-click to close one. Closing a tab only closes it; the project stays in your projects.
- A new world built from chat, a loaded JSON file and a new story board each open in their own tab.
- Open tabs come back after a reload.

Shortcuts: `Alt+T` new tab · `Alt+O` open in a tab · `Alt+W` close tab · `Alt+.` / `Alt+,` next / previous tab.

## ⚡ Quick Board

Two ways in:

- **✍️ Story / prompt / images.** Paste anything: a story, a script, a scene description or one line, in English or Hinglish, and add up to 5 reference images (location plates, characters, mood). A live "Quick read" shows the scenes, characters and mood it found. **✨ Plan & build board** has the AI plan the scenes (a new scene where the location or time changes, up to 4) and a shot list. It then builds each 3D set with the right characters and blocking (seated at the table, walking…), sets each scene's lighting look, places a camera for every frame and renders the board. **📝 Plan only** lets you edit the shot list before building. Frames: Auto, 4, 6, 8 or 12.
- **🎬 Current scene.** Uses the set you have open. **✨ Smart picks** ranks ready shot lists for your scene and story: dialogue coverage, establishing, character intro, tension / interrogation, action / chase, romance, horror, comedy, single / monologue, crowd / event, product, and 8-angle turnaround. Pick subjects A and B, or press **✨ Suggest shots** to let the AI cover the scene.

Every frame is a spec, shown as chips you click to change: **shot size**, **angle**, **viewpoint**, who it's on, **composition**, **lighting**, **camera move** and **lens**. Changing a chip re-frames and re-renders just that frame. Auto-framing handles the craft:

- the 180° rule;
- eyes on the upper third, with lead room in the direction they look;
- OTS and dirty singles keep the near shoulder at the frame edge;
- POV from the right eye height;
- wide shots stay inside the room's walls, widening the lens if needed.

The scene header sets each scene's lighting look; a frame can override it (for example a Rembrandt close-up inside a low-key scene).

**🔎 Shot library** (searchable, with smart suggestions when the box is empty):

| Category | Options |
|---|---|
| Shot size | 9 sizes: EWS, WS, FS, MWS/cowboy, MS, MCU, CU, ECU, insert |
| Angle | 10: eye, shoulder, high, low, bird's-eye, worm's-eye, Dutch (real camera roll), hip, ground, aerial |
| Viewpoint | 11: front, ¾, profile, ¾ back, behind, two-shot, OTS, dirty single, clean single, POV, group |
| Composition | 12: auto, rule of thirds, centered, symmetry, negative space, short-siding, golden ratio, frame within a frame, foreground layering, leading lines, diagonal, low horizon |
| Lighting | 25 setups: three-point, Rembrandt, loop, butterfly/Paramount, split, broad, short, rim, under light, silhouette, high key, low key/noir, chiaroscuro, window, practicals, golden hour, blue hour, moonlight, overcast, hard noon, neon, teal & orange, firelight, stage spot |
| Camera move | 20: static, push in, dolly in/out, truck, pan, tilt, crane, arc, zoom, crash zoom, dolly zoom (Vertigo), whip pan, handheld |

Search understands names, short codes and moods ("tense", "romantic", "horror"). Picking a size, angle or view adds a frame; a lighting look sets the scene; composition and moves apply to every frame of the scene. With a frame selected, the pick applies only to that frame. The same library powers the Cameras tab (**Shot builder**: compose a shot and add it, or add a whole shot list as cameras) and the Lights tab (**Lighting setups**). The terms and definitions follow standard cinematography references: StudioBinder, Videomaker, MasterClass, No Film School.

## 🕘 History, Trash and backups

- **Version history** (`Alt+H` or 🕘 on the top bar): versions are kept for **60 days**. Every project gets an auto-save every 10 minutes of work, a version before and after each AI build, one for each board, and any you save by name. **↺ Restore** brings a version back (undo still works), and **⧉ As copy** opens it as a new project.
- **Trash**: deleting a project moves it to the 🗑 Trash for **30 days**, with its history, so you can restore it.
- **⬇ Backup** downloads every project, its board, its history and the Trash as one JSON file. **⬆ Restore a backup** merges such a file back in.

Everything lives in this browser (IndexedDB), so download a backup before clearing site data.

## AI engine (⚙ AI & MCP)

| Engine | Where |
|---|---|
| **ChatGPT (your ChatGPT plan)** | Local app. **Continue with ChatGPT** signs in with your ChatGPT account (OpenAI's *Sign in with ChatGPT* for open-source, locally hosted apps); building sets, planning boards, scene reviews and image prompts then run on your ChatGPT plan's usage. No API key, nothing to register. Pick the model in the chat bar. The composer shows "Using ChatGPT plan" with **Manage usage** (ChatGPT → Settings → Usage, where you can cap World Builder's share). Not available on the claude.ai page: OpenAI only lets this sign-in finish on your own computer. |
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
      "env": { "WB_URL": "http://127.0.0.1:5173" }
    }
  }
}
```

Tools: `plan_board` (a story → planned, built and rendered storyboard by the app's engine), `set_board_plan` (build a board from a plan the AI app wrote, scenes may include full world JSON), `storyboard` (the annotated board as a PNG), `world_format` and `board_plan_format` (the formats and every shot-library id), `get_scene`, `set_scene`, `build_world`, `add_object`, `add_character` (with `face` to turn toward someone), `add_crowd`, `add_light`, `add_camera` (presets or explicit), `update_item`, `remove_item`, `animate_character`, `set_lock`, `check_scene` (QC: what looks wrong, optionally auto-fix), `list_shots` (shot type, lens, who is in frame, key light, ready prompt), `render_shot` (PNG), `render_board` (PNG). Locked items can't be moved or removed from MCP either.

MCP needs the local app; the claude.ai Artifact can't run it.

### Continue with ChatGPT: how it works

1. `npm start`, open http://localhost:5173 → **⚙ AI & MCP** → **ChatGPT (your ChatGPT plan)** → **Continue with ChatGPT**.
2. A ChatGPT window opens: sign in and allow World Builder. The first time, ChatGPT registers this World Builder on your computer as an app on your account (no developer account, no key).
3. Back in World Builder: pick a model, **Save**. Done.

Under the hood: OAuth 2.0 with PKCE against `auth.openai.com`, the sign-in returns to `http://127.0.0.1:<port>/auth/chatgpt/callback` on the local server, and requests go to OpenAI's Responses API with your token (`stream: true`, `store: false`). Tokens stay in `.world-builder/chatgpt.json` on your computer (git-ignored) and never reach the web page; **Sign out** revokes them. World Builder can't see your ChatGPT chats, memories or files. If your plan's share for World Builder runs out, it says so with a **Manage usage** button. Eligibility and limits are OpenAI's (Go, Plus, Pro and Business at the time of writing; Business admins must allow the app); see [Using your ChatGPT plan in other apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites). OpenAI offers this to open-source, locally hosted apps; a paid or hosted version of World Builder would need OpenAI's approval.

### ChatGPT and other web AI apps (remote MCP with one-click login)

ChatGPT runs in the cloud, so it can't reach `localhost`. World Builder therefore serves a second MCP endpoint, `/mcp` (Streamable HTTP), with its own OAuth login, which a tunnel makes reachable:

1. Run `npm start` and keep World Builder open in your browser.
2. In a second terminal, start a tunnel:

   ```bash
   npm run tunnel
   ```

   This is a Cloudflare quick tunnel and needs no account; `ngrok http 5173` also works. It prints an `https://…` address. Use an HTTP tunnel like these, not a raw TCP forward (`ssh -R`, `ngrok tcp`): those make outside requests look like they come from this computer.
3. In ChatGPT: Settings → Apps & Connectors → Advanced → turn on **Developer mode** → **Create**. Use the URL `https://<your-tunnel>/mcp` and Authentication **OAuth**. ⚙ AI & MCP shows the exact URL with a Copy button once the tunnel has been used.
4. A login page opens. Click **Allow** in World Builder, or type the 6-digit login code shown in ⚙ AI & MCP. That's it.

ChatGPT can then:
- write the scenes itself (`world_format`, `set_scene`, `add_*`);
- plan whole storyboards (`board_plan_format` + `set_board_plan`);
- render frames (`render_shot`, `storyboard`), which you can turn into images in the same chat.

No Claude key is needed for this.

Safety:
- The server listens on `127.0.0.1` only. Through the tunnel only `/mcp`, the OAuth endpoints and a landing page answer. The editor, its APIs (including any Claude key on the server) and the bridge only answer requests from this computer.
- Other websites open in your browser can't drive World Builder: `/api/*` and the local `/mcp` refuse requests from other origins and accept JSON only, and bridge replies must carry the open tab's secret.
- Logins need your Allow or the code, and use PKCE. The 6-digit code works once; after 10 wrong codes in total it is replaced and code entry pauses for a minute (World Builder tells you). Registrations and login starts are rate-limited.
- Access tokens last 24 hours and are refreshed silently (the old one stops working); refresh tokens expire after 60 days. Hashes only are stored in `.world-builder/` (git-ignored). **Disconnect all AI apps** in ⚙ revokes them.
- Stop the tunnel when you're done.

Developer mode, plan availability and menu names are ChatGPT's and can change; check OpenAI's current docs if a step looks different.

## Open it on claude.ai (no API key)

```bash
npm run artifact
```

This builds `dist-artifact/`, the same app shaped as a claude.ai Artifact. Published there, the agent runs on the viewer's own Claude account (the page asks once for permission), photos go to Claude for image-to-scene, and files save through Claude's download prompt. The GLB is zipped there, because Artifacts can't save `.glb` directly.

## Previs workflow (location plate → blocking → shots)

1. **Location plate se scene:** attach / paste / drag a photo and send. The agent rebuilds the room: walls, tiled floor, furniture, windows, props and the lighting mood.
2. **People tab:** add Man / Woman / Youth / Child mannequins (auto-named Man_1…, color-coded, labelled; rename in the inspector), or a **crowd**: standing, walking (animated in video), seated audience (with seats), conversation clusters, rally, queue or mixed. Set count, area, palette and facing; shuffle; "Make individuals editable" turns a crowd into separate characters.
3. **Drag & drop:** drag any object, prop, character, crowd or light card from the library onto the canvas. It lands on the floor or tabletop under the cursor; drop a character on a chair and it sits.
   **Moving things is precise:** nothing moves until the pointer travels a few pixels (a click never nudges anything), the point you grab stays under the cursor 1:1, low grazing views can't fling an item to the horizon, small props climb onto tables and shelves while furniture stays on the floor. **🧲 Magnetic snap** (`Shift+N`, on by default): walls and furniture click together edge to edge, line up flush at corners and sit tight against a room's walls, with a pink guide line; hold `Ctrl`/`⌘` while dragging to place freely. Works with the move gizmo too.
4. **Pose by chat:** "make the characters sit on the chairs facing each other as if they are talking and dining". Poses: stand, sit, walk, talk, wave, point, crouch, lie. ✏ Pose joints bends shoulders, elbows, hips, knees, torso and head.
5. **Cameras tab:** shot presets (Current view, Front wide/medium/close-up, OTS on A/B, Side follow/close, Back medium, Top wide, 45° high, Low angle). Two-character presets keep every camera on one side of the action line (180° rule).
6. **Camera inspector:** focal length (mm), aspect ratio (16:9, 2.39:1, 4:3, 1:1, 9:16), look-at a character or a free point, position, and a live preview. **Enter camera view** (`0`) looks through it; drag to reframe, scroll to dolly.
7. **Camera moves:** static, dolly in/out, orbit left/right, pan left/right, crane up/down, with a duration. ▶ Play previews it.
8. **Place & move anything:** point at an item to select it (hover-select, `H`; locked things are never hover-selected), drag it over floors and tabletops, `Shift`+drag for height. While placing: scroll or `[` `]` to turn, click to drop, `Shift`+click to drop another. A compass dial sets direction; "Face camera" / "Face <name>" turn characters. Grid snap: `N`.
9. **Edit any part:** double-click a model (or `Enter`). Click any piece and move / rotate / scale it with the gizmo (`G`/`Y`/`U`), type exact values, recolor, duplicate, delete, or add new pieces (box, sphere, cylinder, cone, ring, wedge). Deleted parts can be restored.
10. **Lights:** edit the sun (direction, height, intensity, color, shadows) and ambient light; add point and spot lights (`L` / `Shift+L`), set intensity, color, range, cone angle, softness, aim and shadows. "Three-point lighting" adds key, fill and rim on the selected character.
11. **🔒 Locks (lock in place):** a lock keeps the item's *location*: it can't be dragged, nudged, dropped or deleted, and AI edits / MCP can't move or remove it. Everything else still works: select it, turn it, resize it, recolor or rename it, edit its parts (AI edits may restyle it too). **The initial location is locked by default:** when a set is built (template, AI build, board scene, or an older project opened for the first time) its rooms, walls, doors, windows and buildings start locked, so clicking and dragging inside the set never shoves it around; dragging on a locked thing turns the view instead. Walls and props you add later are free. Unlock any time: 🔓 in the selection bar, the inspector or the Objects list, `Ctrl+L`, or the 🔒 menu, which also locks whole groups (location & set, props, characters, crowds, lights, cameras, and sky/sun/ambient) and `Ctrl+Shift+L` everything.
12. **🩺 Scene check (QC agent):** a QC agent watches the 3D model and flags what looks wrong, each with a one-click fix: things floating above or sunk into the floor, duplicates stacked in one spot, furniture passing through furniture or walls, props poking through a room's walls, people standing inside props or each other, sitting on thin air or floating, gaps between walls that should meet, walls a few degrees off square, odd scales, blocked doors, cameras inside objects or looking through a wall, night scenes with no lights, no cameras yet. The 🩺 badge counts open issues; when your last change made something look wrong it tells you once (with ✨ Fix / 👁 Show); after every AI build it reports in the chat. **✨ Fix all** applies every safe fix; **🤖 Ask AI to review** sends a screenshot and the scene to Claude (or your local model) for a director's-eye second opinion (props that don't fit the era, people facing away from each other, lighting that doesn't match the time of day, coverage gaps). `Alt+C`. Also an MCP tool (`check_scene`).
13. **ⓘ Info labels** (`I`, or ⓘ under the axis gizmo): names of every character, prop, crowd, camera and light float in the 3D view, the location and its rooms are tagged 📍, and a card shows the location, interior/exterior, time of day and the cast. Far-away prop names fade so busy sets stay readable. With Info on, renders with labels name the props and the location too.
14. **Render:** Image (720p/1080p/4K PNG), Video (WebM of a camera move) or Shot sheet.
15. **Shot pack for AI models (Export → Shot pack):** a ZIP with, per shot, the render, depth map, normal map, segmentation mask, OpenPose skeleton (PNG + JSON), `shot.json` (lens, FOV, camera height/tilt/heading, who is in frame and where, facing, key-light direction relative to camera, practicals, set dressing) and `prompt.txt` (prompt + negative prompt; "✨ Improve with Claude" rewrites it). Plus shot sheet, `prompts.txt`, `scene.json` and a README.

**Panels that get out of the way:** the library, the inspector and the chat tuck away while you work in the canvas (any drag in the view, or a click on empty space) and come back when you need them: clicking an object slides the inspector in, the rail opens the library, the 💬 pill (or `/`) opens the chat, the ⚙ tab on the right edge brings the inspector back. 📌 pins a panel so it stays docked in the viewport. `\` hides or shows all panels at once.

Also: command palette (`Ctrl+K`) for every action, scattered trees/rocks that can be made individually editable, a scene panel (sky, background, fog, brightness, labels/grid), outliner, undo/redo, auto-save.

## Shortcuts (rebindable)

`?` (or ⌨ on the top bar) lists every shortcut grouped by what it does; click one and press a new key to rebind it (conflicts are flagged, reset per key or all). Shortcuts only fire where they make sense: video keys only in Video mode, transform keys only with something selected.

| Group | Default keys |
|---|---|
| General | `A` normal cursor (drops every tool, back to the 3D view) · `Ctrl+K` palette · `?` shortcuts · `/` chat · `Alt+C` scene check · `Alt+M` menu · `Alt+1/2/3` modes · `Alt+H` history · `H` hover-select · `Esc` back out one step |
| Tabs | `Alt+T` new · `Alt+O` open · `Alt+W` close · `Alt+.` / `Alt+,` next / previous |
| Edit | `Ctrl+Z` / `Ctrl+Shift+Z` · `Ctrl+D` duplicate · `Del` · `Ctrl+C` / `Ctrl+V` · `Ctrl+L` lock · `Ctrl+Shift+L` lock all · `Enter` edit parts |
| Transform | `G` `Y` `U` gizmo · arrows nudge (`Shift` 1 m, `Alt` 1 cm) · `PgUp`/`PgDn` height · `[` `]` turn · `End` drop · `N` grid snap · `Shift+N` magnetic snap (hold `Ctrl`/`⌘` while dragging to skip it) |
| View | `Tab` hand tool (drag anywhere to change the angle, nothing gets selected or moved; `Tab`/`A`/`Esc` to leave) · hold `⌥ Option`/`Alt` + drag orbit · hold `⌘`/`Ctrl` + drag zoom · hold `Space` + drag pan · `=` / `-` zoom · `Z` frame · `I` info labels · `\` hide panels · `F` fly/orbit · `1` reset · `2` iso · `3` top · `4` walk |
| Cameras / add | `V` camera from my view · `0` look through · `L` point light · `Shift+L` spot · `P` character |
| Video | `Space` play · `K` camera key · `,` `.` step ¼ s · `Home` start |

**Look around without touching the scene:** hold `⌥ Option`/`Alt` and drag to orbit, `⌘`/`Ctrl` and drag to zoom, `Space` and drag to pan (a quick `Space` tap still plays in Video mode). These never select or move anything, even when you start the drag on an object; a hint bar shows which one is active. `Shift`+scroll or a sideways trackpad swipe pans; `⌘`/`Ctrl`+scroll (or a pinch) zooms fast toward the cursor. ＋ / － / ⤢ / ✋ / ⓘ under the axis gizmo zoom, frame everything, toggle the hand tool and info labels.

Orbit view: left-drag rotate, right-drag pan, scroll zoom (toward the cursor), arrow keys move (when nothing is selected), `Q`/`E` down/up. **Axis gizmo** (top-right X/Y/Z): click an axis to look along it (Y = top view), drag the gizmo to orbit, double-click it for the ¾ view. The camera never dips under the ground, and the depth range follows the zoom so close-ups don't flicker. Fly (`F`): click to lock the mouse, `WASD`, `Space`/`C` up/down, `Shift` fast, `Esc` release. (`A` is the normal-cursor key everywhere except while flying.)

## Export
- **GLB**: opens in Blender, Unity, Unreal, or any glTF viewer.
- **JSON**: the full world (set, characters, crowds, cameras, lights, timeline, locks). Load it back later.
- **PNG / WebM / shot sheet / board PNG / shot pack ZIP**.

## How it works
- `schema.mjs`: the world format (Zod), enforced with structured outputs on the Claude API.
- `server.mjs`: Claude API and OpenAI-compatible engines, the image-prompt writer, the MCP bridge (SSE to the open tab), and the remote `/mcp` endpoint.
- `chatgpt.mjs`: Continue with ChatGPT (sign-in, token refresh, model list, streamed Responses calls on the user's ChatGPT plan).
- `mcp-tools.mjs`: the MCP tools, shared by `mcp-server.mjs` (stdio, for Claude Desktop / Code / Cursor) and `/mcp` (HTTP, for ChatGPT and web AI apps) · `remote.mjs`: OAuth login (dynamic registration, PKCE, Allow-in-app or code) and the network guard.
- `public/app.js`: editor core (selection, placing, drag & drop, locks, keymap, inspector, chat, undo, projects).
- `public/tabs.js` project tabs · `public/navgizmo.js` X/Y/Z axis gizmo · `public/snap.js` footprints and 🧲 magnetic snap · `public/qc.js` 🩺 scene check · `public/home.js` menu and ⚙ settings · `board.js` Quick Board · `video.js` + `anim.js` timeline and actions · `crowd.js` crowds.
- `public/shotlib.js` the shot library (sizes, angles, viewpoints, composition, lighting, moves, coverage presets, smart suggestions, search) · `framing.js` auto-framing and lighting setups · `planner.js` story → scenes + shot list (AI prompt, validation, offline planner) · `libui.js` search box and pickers · `history.js` versions, Trash and backups (IndexedDB).
- `public/world.js` + `props.js` + `parts.js`: environment, assets, part editing · `characters.js` posable mannequins with walk/run gaits.
- `public/cameras.js` lens math, presets with the 180° rule, moves · `lights.js` · `render.js` stills/WebM/sheets · `export-pack.js` shot packs.
- `public/agent.js`: picks the engine (claude.ai, server, custom, offline) · `offline.js` offline generator · `keymap.js`, `palette.js`, `toast.js`, `projects.js`, `bridge.js`.

Asset kinds: interior (table, chair, sofa, bed, shelf, cabinet, door, window, candle, plate, bottle, rug, plant, floor_lamp, tv, room), outdoor (tree, pine, palm, bush, rock, mountain, cloud, house, hut, tower, skyscraper, lamp, car, water, crystal), and shapes (box, sphere, cylinder, cone, torus, wall, fence, road, bridge). The agent builds anything else from primitives.
