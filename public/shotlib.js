// 🎥 Shot library: shot sizes, camera angles, viewpoints, composition, lighting setups and camera
// moves, compiled from standard cinematography references (StudioBinder, Videomaker, MasterClass,
// No Film School, Adobe, Epidemic Sound guides). Every entry maps to real camera or light
// parameters in framing.js, so picking one changes the 3D shot, not just a label.

export const CATS = {
  size: { label: "Shot size", icon: "🔭" },
  angle: { label: "Angle", icon: "📐" },
  view: { label: "Viewpoint", icon: "👁" },
  comp: { label: "Composition", icon: "🖼" },
  light: { label: "Lighting", icon: "💡" },
  move: { label: "Camera move", icon: "🎞" },
};

export const LIB = {
  size: [
    { id: "ews", name: "Extreme wide", short: "EWS", aka: ["establishing", "extreme long shot", "els", "landscape", "vista"], desc: "The setting dominates and people are tiny: opens a scene, shows scale.", cover: 9, lens: 18, tags: ["establishing", "scale", "isolation", "epic", "exterior"] },
    { id: "ws", name: "Wide shot", short: "WS", aka: ["long shot", "ls", "master", "full scene"], desc: "Whole body with room around it: geography and blocking.", cover: 2.8, lens: 24, tags: ["establishing", "master", "action", "comedy", "dialogue"] },
    { id: "fs", name: "Full shot", short: "FS", aka: ["full body", "head to toe"], desc: "Head to toe fills the frame: costume and body language.", cover: 1.3, lens: 28, tags: ["action", "character", "dance", "fight"] },
    { id: "mws", name: "Medium wide / cowboy", short: "MWS", aka: ["cowboy", "american shot", "medium long", "knee shot", "3/4 shot"], desc: "Mid-thigh up: gesture with a little setting.", cover: 0.78, lens: 32, tags: ["western", "standoff", "dialogue", "action"] },
    { id: "ms", name: "Medium shot", short: "MS", aka: ["waist shot", "mid shot"], desc: "Waist up: the natural, neutral conversation framing.", cover: 0.55, lens: 35, tags: ["dialogue", "interview", "neutral", "comedy"] },
    { id: "mcu", name: "Medium close-up", short: "MCU", aka: ["chest shot", "bust shot"], desc: "Chest up: emotion with some body language.", cover: 0.36, lens: 50, tags: ["dialogue", "emotion", "interview", "drama"] },
    { id: "cu", name: "Close-up", short: "CU", aka: ["closeup", "face", "tight shot"], desc: "The face fills the frame: emotion, reaction, intimacy.", cover: 0.22, lens: 65, tags: ["emotion", "reaction", "intimate", "tension", "romance", "drama", "sad"] },
    { id: "ecu", name: "Extreme close-up", short: "ECU", aka: ["eyes", "xcu", "macro", "extreme closeup"], desc: "Only the eyes or lips: intensity, a decisive moment.", cover: 0.09, lens: 100, tags: ["tension", "horror", "intense", "reveal", "thriller"] },
    { id: "insert", name: "Insert / detail", short: "INS", aka: ["cut-in", "cutaway", "detail", "object", "hands", "prop"], desc: "A prop or hands up close: a clue, an action, a reveal.", cover: 0.45, lens: 85, tags: ["detail", "clue", "product", "reveal", "mystery"] },
  ],
  angle: [
    { id: "eye", name: "Eye level", aka: ["neutral", "straight on"], desc: "Neutral and honest: the viewer meets them as an equal.", elev: 0, tags: ["neutral", "dialogue", "interview", "romance"] },
    { id: "shoulder", name: "Shoulder level", aka: ["slightly low"], desc: "Just below the eyes: subtly stronger; the everyday coverage angle.", elev: -5, tags: ["dialogue", "neutral"] },
    { id: "high", name: "High angle", aka: ["looking down", "downshot"], desc: "Looks down: the subject seems smaller, weaker or watched.", elev: 28, tags: ["vulnerable", "weak", "sad", "surveillance", "isolation"] },
    { id: "low", name: "Low angle", aka: ["looking up", "hero angle", "upshot"], desc: "Looks up: power, menace, heroism.", elev: -18, tags: ["power", "hero", "menace", "villain", "action", "dominance"] },
    { id: "overhead", name: "Bird's-eye / overhead", aka: ["top down", "top shot", "god's eye", "birds eye", "plan view"], desc: "Straight down: pattern, fate, disorientation.", elev: 88, tags: ["pattern", "fate", "crowd", "map", "establishing"] },
    { id: "worm", name: "Worm's-eye", aka: ["extreme low", "ground looking up", "worms eye"], desc: "From the ground looking steeply up: towering, imposing.", elev: -50, ground: true, tags: ["power", "imposing", "giant", "action", "architecture"] },
    { id: "dutch", name: "Dutch angle", aka: ["canted", "tilted", "oblique", "dutch tilt"], desc: "Horizon tilted ~18°: unease, madness, disorientation.", elev: 0, roll: 18, tags: ["tension", "horror", "thriller", "chaos", "madness"] },
    { id: "hip", name: "Hip level", aka: ["waist level", "gunslinger"], desc: "From the hips: standoffs, hands, walking.", height: 0.52, tags: ["western", "standoff", "action"] },
    { id: "ground", name: "Ground level", aka: ["floor level", "knee level", "low to the ground"], desc: "Camera on the floor: footsteps, things approaching.", height: 0.07, tags: ["action", "approach", "mystery"] },
    { id: "aerial", name: "Aerial / drone", aka: ["drone", "helicopter", "crane high", "high wide"], desc: "High and far above: geography, travel, scale.", elev: 40, far: 3, tags: ["establishing", "epic", "travel", "exterior", "crowd"] },
  ],
  view: [
    { id: "three_q", name: "¾ front", aka: ["three quarter", "45 degree", "angled"], desc: "About 40° off the face: the classic, flattering single.", az: 40, tags: ["dialogue", "neutral", "portrait"] },
    { id: "front", name: "Front", aka: ["frontal", "facing camera", "straight on"], desc: "Square to the face: direct, confessional.", az: 0, tags: ["interview", "confession", "symmetry", "confrontation"] },
    { id: "profile", name: "Profile", aka: ["side", "side on", "side view"], desc: "90° side view: distance, contemplation, a face-off.", az: 90, tags: ["contemplation", "standoff", "walking"] },
    { id: "back_q", name: "¾ back", aka: ["three quarter back", "over the back"], desc: "Behind and to the side: we see what they see.", az: 140, tags: ["mystery", "follow", "reveal"] },
    { id: "behind", name: "From behind", aka: ["back", "rear", "back shot"], desc: "Behind the subject: mystery, following, the world ahead.", az: 180, tags: ["mystery", "follow", "reveal", "isolation"] },
    { id: "two_shot", name: "Two-shot", aka: ["two shot", "2-shot", "duo", "couple"], desc: "Both people in one frame: the relationship.", rel: "two", tags: ["dialogue", "romance", "relationship", "comedy"] },
    { id: "ots", name: "Over the shoulder", aka: ["ots", "over shoulder"], desc: "Past one person's shoulder onto the other: dialogue coverage.", rel: "ots", tags: ["dialogue", "conversation", "argument", "romance"] },
    { id: "dirty", name: "Dirty single", aka: ["dirty", "foreground shoulder"], desc: "A single with a sliver of the other person in the foreground.", rel: "dirty", tags: ["dialogue", "tension"] },
    { id: "clean", name: "Clean single", aka: ["single", "clean"], desc: "One person alone in frame, close to the other's eyeline.", rel: "clean", tags: ["dialogue", "emotion", "reaction"] },
    { id: "pov", name: "Point of view", aka: ["pov", "first person", "subjective", "through their eyes"], desc: "Through a character's eyes.", rel: "pov", tags: ["horror", "thriller", "subjective", "chase", "reveal"] },
    { id: "group", name: "Group shot", aka: ["three shot", "ensemble", "everyone"], desc: "Everyone in frame.", rel: "group", tags: ["ensemble", "party", "family", "meeting", "crowd"] },
  ],
  comp: [
    { id: "auto", name: "Auto", aka: ["default", "smart"], desc: "Thirds with lead room for singles, centered for groups and wides.", tags: [] },
    { id: "thirds", name: "Rule of thirds", aka: ["thirds", "off center", "lead room", "looking room"], desc: "Eyes on the upper third, body on a vertical third, looking into the open side.", sx: "lead", tags: ["neutral", "dialogue", "portrait"] },
    { id: "center", name: "Centered", aka: ["centre", "middle", "bullseye"], desc: "Subject dead center: direct, confrontational, iconic.", sx: 0, tags: ["confrontation", "iconic", "interview"] },
    { id: "symmetry", name: "Symmetry", aka: ["symmetrical", "one point perspective", "wes anderson"], desc: "Centered and square to the set: order, formality, unease.", sx: 0, snap: 90, level: true, tags: ["formal", "order", "comedy", "uneasy", "architecture"] },
    { id: "negative", name: "Negative space", aka: ["empty space", "isolation", "lonely framing"], desc: "Subject small at the edge of a big empty frame: loneliness, scale.", sx: "far", widen: 1.9, tags: ["isolation", "sad", "lonely", "minimal", "horror"] },
    { id: "short_side", name: "Short-siding", aka: ["short side", "no lead room", "broken looking room"], desc: "Looks toward the near edge: trapped, uneasy, off balance.", sx: "short", tags: ["tension", "trapped", "uneasy", "thriller"] },
    { id: "golden", name: "Golden ratio", aka: ["phi", "fibonacci", "golden section"], desc: "Subject at 0.38 of the frame: like thirds, slightly tighter.", sx: "golden", tags: ["portrait", "elegant"] },
    { id: "frame_in_frame", name: "Frame within a frame", aka: ["doorway", "window framing", "frame in frame", "through the door"], desc: "Shoots through a door or window so the set frames the subject.", through: ["door", "window"], tags: ["voyeur", "trapped", "mystery", "isolation"] },
    { id: "foreground", name: "Foreground layering", aka: ["layering", "depth", "dirty foreground", "foreground framing"], desc: "Shoots past a near object for depth.", through: ["*"], tags: ["depth", "voyeur", "cinematic"] },
    { id: "leading_lines", name: "Leading lines", aka: ["lines", "vanishing point", "corridor", "perspective lines"], desc: "The set's lines (road, table, wall) run toward the subject.", along: true, tags: ["journey", "focus", "architecture", "corridor"] },
    { id: "diagonal", name: "Diagonal", aka: ["dynamic", "diagonals", "45 to the set"], desc: "Camera at 45° to the set's lines: energy, movement.", snap: 45, offset: 45, tags: ["action", "dynamic", "energy"] },
    { id: "low_horizon", name: "Low horizon / big sky", aka: ["sky", "low horizon", "big sky"], desc: "Horizon on the bottom third: freedom, scale, sky.", sy: -0.33, tags: ["exterior", "epic", "freedom"] },
  ],
  light: [
    { id: "natural", name: "Scene light", aka: ["natural", "available light", "as built", "none"], desc: "Keep the set's own sun, sky and practicals.", scope: "scene", tags: [] },
    { id: "three_point", name: "Three-point", aka: ["3 point", "key fill back", "classic"], desc: "Key, softer fill and a back rim: clean, standard, flattering.", scope: "subject", tags: ["interview", "neutral", "dialogue", "corporate"] },
    { id: "rembrandt", name: "Rembrandt", aka: ["triangle", "painterly"], desc: "Key high at 45° with no fill: a triangle of light on the far cheek.", scope: "subject", tags: ["drama", "moody", "portrait", "tension"] },
    { id: "loop", name: "Loop", aka: ["loop lighting"], desc: "Key 30° off and a little high: small nose shadow, soft fill.", scope: "subject", tags: ["portrait", "neutral", "romance"] },
    { id: "butterfly", name: "Butterfly / Paramount", aka: ["paramount", "glamour", "beauty"], desc: "Key high in front: butterfly shadow under the nose, glamour.", scope: "subject", tags: ["glamour", "beauty", "romance", "fashion"] },
    { id: "split", name: "Split", aka: ["half face", "side light"], desc: "Key at 90°: half the face lit, half dark. Duality, conflict.", scope: "subject", tags: ["tension", "villain", "conflict", "mystery", "noir"] },
    { id: "broad", name: "Broad", aka: ["broad lighting"], desc: "Key lights the side of the face toward the camera: open, friendly.", scope: "subject", tags: ["comedy", "friendly", "open"] },
    { id: "short", name: "Short", aka: ["short lighting", "narrow"], desc: "Key lights the side away from the camera: slimming and moody.", scope: "subject", tags: ["drama", "moody", "portrait"] },
    { id: "rim", name: "Rim / backlight", aka: ["back light", "kicker", "edge light", "halo"], desc: "Strong light from behind outlines the subject against the background.", scope: "subject", tags: ["romance", "dream", "hero", "separation"] },
    { id: "under", name: "Under light", aka: ["horror light", "monster light", "uplight", "flashlight under face"], desc: "Light from below the face: unnatural, scary.", scope: "subject", tags: ["horror", "scary", "ghost", "campfire story"] },
    { id: "silhouette", name: "Silhouette", aka: ["contre-jour", "backlit silhouette"], desc: "Bright background, unlit subject: mystery, iconic shapes.", scope: "scene", tags: ["mystery", "iconic", "romance", "sunset", "reveal"] },
    { id: "high_key", name: "High key", aka: ["bright", "sitcom", "even light", "commercial"], desc: "Bright, even, few shadows: comedy, ads, optimism.", scope: "scene", tags: ["comedy", "happy", "commercial", "product", "morning"] },
    { id: "low_key", name: "Low key / noir", aka: ["noir", "dark", "film noir", "moody"], desc: "One hard key, deep shadows, almost no fill: thriller, noir.", scope: "scene", tags: ["noir", "thriller", "tension", "mystery", "night", "crime"] },
    { id: "chiaroscuro", name: "Chiaroscuro", aka: ["hard contrast", "caravaggio"], desc: "Hard side key against darkness: extreme light-dark contrast.", scope: "scene", tags: ["drama", "tension", "art", "villain"] },
    { id: "window", name: "Window light", aka: ["daylight interior", "motivated", "soft window"], desc: "Soft daylight motivated by a window: natural and real.", scope: "scene", tags: ["natural", "drama", "morning", "sad", "interior"] },
    { id: "practical", name: "Practicals", aka: ["lamps", "candles", "motivated practical", "warm interior"], desc: "Lamps and candles in the set carry the light: warm, intimate.", scope: "scene", tags: ["intimate", "night", "romance", "interior", "dinner"] },
    { id: "golden_hour", name: "Golden hour", aka: ["sunset", "magic hour", "warm low sun"], desc: "Low warm sun, long shadows, glowing rim.", scope: "scene", tags: ["romance", "nostalgia", "sunset", "hope", "exterior"] },
    { id: "blue_hour", name: "Blue hour", aka: ["dusk", "twilight", "evening blue"], desc: "Cool deep-blue twilight with warm practical accents.", scope: "scene", tags: ["melancholy", "dusk", "city", "calm"] },
    { id: "moonlight", name: "Moonlight", aka: ["night", "moon", "night exterior"], desc: "Cool blue key from high above, dark surroundings.", scope: "scene", tags: ["night", "mystery", "horror", "romance"] },
    { id: "overcast", name: "Overcast", aka: ["cloudy", "soft daylight", "flat"], desc: "Soft, shadowless daylight: realism, gloom.", scope: "scene", tags: ["sad", "realism", "documentary", "gloom"] },
    { id: "hard_noon", name: "Hard noon / top light", aka: ["midday", "top light", "harsh sun"], desc: "Sun overhead: harsh shadows, eye sockets dark, heat.", scope: "scene", tags: ["heat", "desert", "western", "tension"] },
    { id: "neon", name: "Neon", aka: ["cyberpunk", "club", "magenta cyan", "rgb"], desc: "Magenta and cyan sources on a dark set: night city, club, sci-fi.", scope: "scene", tags: ["cyberpunk", "night", "club", "scifi", "city"] },
    { id: "teal_orange", name: "Teal & orange", aka: ["blockbuster", "complementary", "orange teal"], desc: "Warm key on skin against a cool teal world.", scope: "scene", tags: ["action", "blockbuster", "cinematic"] },
    { id: "firelight", name: "Firelight / candle", aka: ["fire", "candle", "campfire", "torch", "diya"], desc: "Low warm flickering source close to the faces.", scope: "scene", tags: ["intimate", "horror", "story", "night", "romance"] },
    { id: "stage", name: "Stage spot", aka: ["spotlight", "theatre", "single spot"], desc: "One hard spot from above on a dark set: performance, isolation.", scope: "scene", tags: ["performance", "isolation", "drama", "music"] },
  ],
  move: [
    { id: "static", name: "Static", aka: ["locked off", "tripod", "still"], desc: "The camera doesn't move: let the action play.", tags: ["neutral", "dialogue", "comedy"] },
    { id: "push_in", name: "Push in", aka: ["slow push", "creep in"], desc: "Slow move toward the subject: realization, tension rising.", tags: ["tension", "realization", "drama", "reveal"] },
    { id: "dolly_in", name: "Dolly in", aka: ["track in", "move in"], desc: "Camera physically moves toward the subject.", tags: ["tension", "focus"] },
    { id: "dolly_out", name: "Dolly out / pull out", aka: ["pull back", "track out", "reveal wide"], desc: "Moves away: reveal the surroundings, isolation.", tags: ["reveal", "isolation", "ending"] },
    { id: "truck_left", name: "Truck left", aka: ["tracking", "crab left", "lateral"], desc: "Slides sideways alongside the action.", tags: ["walking", "action", "follow"] },
    { id: "truck_right", name: "Truck right", aka: ["tracking", "crab right", "lateral"], desc: "Slides sideways alongside the action.", tags: ["walking", "action", "follow"] },
    { id: "pan_left", name: "Pan left", aka: ["swivel left"], desc: "Turns horizontally on the spot.", tags: ["follow", "reveal"] },
    { id: "pan_right", name: "Pan right", aka: ["swivel right"], desc: "Turns horizontally on the spot.", tags: ["follow", "reveal"] },
    { id: "tilt_up", name: "Tilt up", aka: ["tilt"], desc: "Pivots up: reveal height, a tall figure, a building.", tags: ["reveal", "power", "architecture"] },
    { id: "tilt_down", name: "Tilt down", aka: ["tilt"], desc: "Pivots down: from sky or face to a detail.", tags: ["reveal", "detail"] },
    { id: "crane_up", name: "Crane / pedestal up", aka: ["boom up", "jib up", "pedestal up", "rise"], desc: "Rises: lift off into a wide, an ending, grandeur.", tags: ["ending", "epic", "reveal"] },
    { id: "crane_down", name: "Crane / pedestal down", aka: ["boom down", "jib down", "pedestal down", "descend"], desc: "Descends into the scene.", tags: ["opening", "establishing"] },
    { id: "orbit_left", name: "Arc left", aka: ["orbit", "circle", "360", "arc"], desc: "Circles around the subject: heightened moment, romance, energy.", tags: ["romance", "hero", "energy"] },
    { id: "orbit_right", name: "Arc right", aka: ["orbit", "circle", "360", "arc"], desc: "Circles around the subject.", tags: ["romance", "hero", "energy"] },
    { id: "zoom_in", name: "Zoom in", aka: ["zoom"], desc: "Lens zooms in without moving: observational, 70s feel.", tags: ["documentary", "reveal"] },
    { id: "zoom_out", name: "Zoom out", aka: ["zoom"], desc: "Lens zooms out without moving.", tags: ["reveal"] },
    { id: "crash_zoom", name: "Crash zoom", aka: ["snap zoom", "fast zoom"], desc: "Very fast zoom in for comic or shock emphasis.", tags: ["comedy", "shock", "action"] },
    { id: "dolly_zoom", name: "Dolly zoom / Vertigo", aka: ["vertigo", "zolly", "contra zoom"], desc: "Dolly in while zooming out: the background warps around the subject.", tags: ["shock", "realization", "horror", "vertigo"] },
    { id: "whip_pan", name: "Whip pan", aka: ["swish pan", "flash pan"], desc: "Very fast pan with motion blur: energy, a transition.", tags: ["action", "comedy", "transition"] },
    { id: "handheld", name: "Handheld", aka: ["shaky", "documentary", "verite"], desc: "Small organic shake: urgency, realism.", tags: ["documentary", "action", "chaos", "realism"] },
  ],
};

// Fast lookup: LIB_BY.size.cu → entry
export const LIB_BY = Object.fromEntries(Object.entries(LIB).map(([k, list]) => [k, Object.fromEntries(list.map((e) => [e.id, e]))]));
export const ids = (cat) => LIB[cat].map((e) => e.id);
export const entry = (cat, id) => LIB_BY[cat]?.[id] || null;
export const label = (cat, id) => { const e = entry(cat, id); return e ? e.short || e.name : id || ""; };

// ---------- coverage presets: ready shot lists ----------
// who: "A" = subject A (other = B), "B" = subject B (other = A). need = characters required.
export const COVERAGE = [
  { id: "dialogue", icon: "💬", name: "Dialogue coverage", need: 2, desc: "Master, two-shot, OTS both ways, close-ups.", tags: ["dialogue", "conversation", "romance", "argument", "interview"], frames: [
    { size: "ws", angle: "eye", view: "two_shot", beat: "Master: the room and both of them" },
    { size: "ms", angle: "eye", view: "two_shot", beat: "Two-shot" },
    { size: "mcu", angle: "shoulder", view: "ots", who: "A", beat: "Over B's shoulder onto A" },
    { size: "mcu", angle: "shoulder", view: "ots", who: "B", beat: "Over A's shoulder onto B" },
    { size: "cu", angle: "eye", view: "clean", who: "A", beat: "A's close-up" },
    { size: "cu", angle: "eye", view: "clean", who: "B", beat: "B's reaction" },
  ] },
  { id: "establishing", icon: "🏙", name: "Establishing", need: 0, desc: "Aerial, wide, then into the subject.", tags: ["establishing", "opening", "exterior", "travel", "city"], frames: [
    { size: "ews", angle: "aerial", view: "front", beat: "Where we are" },
    { size: "ws", angle: "eye", view: "three_q", beat: "The place at eye level" },
    { size: "ms", angle: "eye", view: "three_q", who: "A", beat: "Our subject" },
  ] },
  { id: "intro", icon: "🌟", name: "Character intro", need: 1, desc: "Reveal from behind to the eyes.", tags: ["hero", "reveal", "introduction", "character"], frames: [
    { size: "ws", angle: "low", view: "behind", who: "A", beat: "A figure from behind" },
    { size: "fs", angle: "low", view: "three_q", who: "A", beat: "Full figure, hero angle" },
    { size: "mcu", angle: "eye", view: "profile", who: "A", beat: "Profile" },
    { size: "cu", angle: "eye", view: "front", who: "A", comp: "center", beat: "The face" },
    { size: "ecu", angle: "eye", view: "front", who: "A", comp: "center", beat: "The eyes" },
  ] },
  { id: "tension", icon: "😰", name: "Tension / interrogation", need: 2, desc: "Power shift with low and high angles, tight frames.", tags: ["tension", "interrogation", "threat", "thriller", "argument", "villain"], frames: [
    { size: "ws", angle: "high", view: "two_shot", beat: "The room closes in", light: "low_key" },
    { size: "mcu", angle: "low", view: "dirty", who: "A", beat: "A dominates" },
    { size: "cu", angle: "high", view: "clean", who: "B", comp: "short_side", beat: "B is cornered" },
    { size: "ecu", angle: "eye", view: "front", who: "B", beat: "B's eyes" },
    { size: "cu", angle: "dutch", view: "three_q", who: "A", beat: "A leans in" },
    { size: "insert", angle: "high", view: "front", who: "A", beat: "The detail that matters" },
  ] },
  { id: "action", icon: "💥", name: "Action / chase", need: 1, desc: "Low wides, tracking, POV and quick inserts.", tags: ["action", "chase", "fight", "run", "escape"], frames: [
    { size: "ws", angle: "low", view: "three_q", who: "A", beat: "The run begins", move: "truck_right" },
    { size: "fs", angle: "ground", view: "front", who: "A", beat: "Coming at us", move: "dolly_out" },
    { size: "ms", angle: "eye", view: "profile", who: "A", beat: "Tracking alongside", move: "truck_left" },
    { size: "ms", angle: "eye", view: "pov", who: "A", beat: "What they see", move: "handheld" },
    { size: "cu", angle: "low", view: "three_q", who: "A", beat: "Effort", move: "handheld" },
    { size: "ews", angle: "aerial", view: "front", beat: "The whole chase" },
  ] },
  { id: "romance", icon: "💞", name: "Romance", need: 2, desc: "Two-shots, soft singles, a hands insert.", tags: ["romance", "love", "date", "wedding", "couple"], frames: [
    { size: "ws", angle: "eye", view: "two_shot", beat: "Together in the place", light: "golden_hour" },
    { size: "ms", angle: "eye", view: "two_shot", beat: "Closer" },
    { size: "mcu", angle: "eye", view: "ots", who: "B", beat: "Looking at B" },
    { size: "cu", angle: "eye", view: "clean", who: "A", beat: "A, softly lit" },
    { size: "insert", angle: "high", view: "front", who: "A", beat: "Hands" },
    { size: "ws", angle: "eye", view: "behind", who: "A", beat: "Walking away together", move: "crane_up" },
  ] },
  { id: "horror", icon: "👻", name: "Horror / suspense", need: 1, desc: "Negative space, POV from behind, under light.", tags: ["horror", "ghost", "scary", "suspense", "haunted"], frames: [
    { size: "ws", angle: "high", view: "three_q", who: "A", comp: "negative", beat: "Too much empty space", light: "low_key" },
    { size: "ms", angle: "eye", view: "behind", who: "A", beat: "Something behind them", move: "push_in" },
    { size: "mcu", angle: "low", view: "front", who: "A", beat: "Lit from below", light: "under" },
    { size: "cu", angle: "dutch", view: "three_q", who: "A", beat: "Wrongness" },
    { size: "ecu", angle: "eye", view: "front", who: "A", beat: "Terror" },
  ] },
  { id: "comedy", icon: "😂", name: "Comedy", need: 1, desc: "Wides for physical comedy, centered reactions.", tags: ["comedy", "funny", "awkward", "sitcom"], frames: [
    { size: "ws", angle: "eye", view: "front", comp: "symmetry", beat: "The setup", light: "high_key" },
    { size: "ms", angle: "eye", view: "two_shot", beat: "The exchange" },
    { size: "mcu", angle: "eye", view: "front", who: "A", comp: "center", beat: "Deadpan reaction" },
    { size: "cu", angle: "eye", view: "front", who: "A", comp: "center", beat: "The look", move: "crash_zoom" },
  ] },
  { id: "monologue", icon: "🎤", name: "Single / monologue", need: 1, desc: "One person: wide to close.", tags: ["monologue", "interview", "speech", "single", "confession"], frames: [
    { size: "ws", angle: "eye", view: "three_q", who: "A", beat: "Them in the space" },
    { size: "ms", angle: "eye", view: "three_q", who: "A", beat: "Settling in" },
    { size: "mcu", angle: "eye", view: "three_q", who: "A", beat: "Speaking" },
    { size: "cu", angle: "eye", view: "front", who: "A", beat: "The key line", move: "push_in" },
  ] },
  { id: "crowd", icon: "👥", name: "Crowd / event", need: 0, desc: "Overhead, high wide, among the people.", tags: ["crowd", "party", "festival", "rally", "market", "wedding", "concert"], frames: [
    { size: "ews", angle: "overhead", view: "front", beat: "The crowd from above" },
    { size: "ws", angle: "high", view: "three_q", beat: "The event" },
    { size: "ms", angle: "eye", view: "three_q", who: "A", beat: "One face in the crowd" },
    { size: "cu", angle: "eye", view: "front", who: "A", beat: "Reaction" },
  ] },
  { id: "product", icon: "📦", name: "Product / insert", need: 0, desc: "Hero angles on an object.", tags: ["product", "commercial", "ad", "object"], frames: [
    { size: "insert", angle: "eye", view: "three_q", beat: "Hero angle", light: "high_key" },
    { size: "insert", angle: "overhead", view: "front", beat: "Top down" },
    { size: "insert", angle: "low", view: "front", beat: "Low and proud" },
    { size: "ecu", angle: "eye", view: "profile", beat: "Detail" },
  ] },
  { id: "turnaround", icon: "🔄", name: "Turnaround", need: 1, desc: "Eight angles around the subject (character or object sheet).", tags: ["turnaround", "character sheet", "reference", "model sheet"], frames: [0, 45, 90, 135, 180, 225, 270, 315].map((a) => ({ size: "fs", angle: "eye", view: "front", az: a, who: "A", comp: "center", beat: `Turn ${a}°` })) },
];

// ---------- smart suggestions ----------
// Words (English + Hinglish) → mood / genre tags.
const KEYWORDS = {
  dialogue: ["talk", "conversation", "dialogue", "discuss", "baat", "says", "asks", "argue", "meeting", "interview", "chat", "explain", "confess"],
  tension: ["tense", "tension", "interrogat", "threat", "suspense", "danger", "standoff", "gussa", "angry", "dar ", "nervous", "blackmail", "hostage"],
  romance: ["love", "romance", "romantic", "date", "kiss", "pyaar", "pyar", "ishq", "couple", "wedding", "shaadi", "propose", "crush"],
  horror: ["horror", "ghost", "scary", "haunted", "bhoot", "monster", "blood", "creepy", "demon", "possessed", "chudail"],
  action: ["chase", "run", "fight", "explosion", "gun", "race", "action", "ladai", "bhaag", "escape", "attack", "punch", "shootout"],
  comedy: ["funny", "comedy", "joke", "laugh", "hasi", "awkward", "silly", "prank"],
  sad: ["sad", "cry", "grief", "lonely", "alone", "funeral", "rona", "udaas", "akela", "loss", "dies", "goodbye", "breakup"],
  power: ["boss", "king", "villain", "power", "dominant", "hero", "don ", "gangster", "leader", "politician"],
  mystery: ["mystery", "clue", "detective", "secret", "investigat", "search", "noir", "missing", "hidden", "jasoos"],
  establishing: ["city", "village", "landscape", "mountain", "arrive", "opening", "town", "shehar", "gaon", "skyline", "valley", "beach"],
  night: ["night", "raat", "moon", "midnight", "dark"],
  sunset: ["sunset", "golden", "dusk", "shaam", "evening"],
  morning: ["morning", "sunrise", "subah", "dawn", "breakfast"],
  crowd: ["party", "crowd", "festival", "wedding", "concert", "market", "bheed", "rally", "protest", "stadium", "mela"],
  product: ["product", "commercial", "advert", " ad ", "bottle", "phone", "watch", "perfume", "shoe"],
  interview: ["interview", "documentary", "testimonial", "podcast", "vlog"],
  dream: ["dream", "memory", "flashback", "sapna", "imagine"],
  cyberpunk: ["neon", "cyberpunk", "club", "futuristic", "sci-fi", "scifi", "robot"],
  intimate: ["dinner", "candle", "whisper", "bedroom", "dining", "kitchen table"],
};
export function moodTags(text = "") {
  const t = " " + text.toLowerCase() + " ";
  const out = new Map();
  for (const [tag, words] of Object.entries(KEYWORDS)) {
    const n = words.reduce((a, w) => a + (t.includes(w) ? 1 : 0), 0);
    if (n) out.set(tag, n);
  }
  return out;
}
// Ranked suggestions for a story/scene text and the current world.
export function suggest({ text = "", world = null, people = null } = {}) {
  const tags = moodTags(text);
  const chars = people ?? world?.characters?.length ?? 0;
  const crowds = world?.crowds?.length || 0;
  if (!tags.size) {
    if (chars >= 2) tags.set("dialogue", 1);
    else if (chars === 1) tags.set("monologue", 1);
    else if (crowds) tags.set("crowd", 1);
    else tags.set("establishing", 1);
  }
  if (crowds) tags.set("crowd", (tags.get("crowd") || 0) + 1);
  const score = (e) => (e.tags || []).reduce((a, t) => a + (tags.get(t) || 0), 0);
  const coverage = COVERAGE.map((c) => ({ c, s: score(c) + (c.id === "dialogue" && chars >= 2 ? 0.5 : 0) - (c.need > Math.max(chars, 0) ? 5 : 0) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c);
  const picks = [];
  for (const cat of ["light", "angle", "size", "comp", "move"]) {
    LIB[cat].map((e) => ({ e, s: score(e) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, cat === "light" ? 3 : 2)
      .forEach(({ e }) => picks.push({ cat, id: e.id }));
  }
  return { tags: [...tags.keys()], coverage: coverage.length ? coverage : [COVERAGE.find((c) => c.id === (chars >= 2 ? "dialogue" : chars ? "monologue" : "establishing"))], picks };
}

// ---------- search ----------
// Matches names, short codes, aliases, tags and descriptions; ranks name/short/alias hits first.
export function search(query, cats = Object.keys(LIB), limit = 24) {
  const q = query.trim().toLowerCase();
  const moods = q.length > 2 ? [...moodTags(q).keys()] : [];
  const out = [];
  for (const cat of cats) for (const e of LIB[cat]) {
    let s = 0;
    if (!q) s = 1;
    else {
      const name = e.name.toLowerCase(), short = (e.short || "").toLowerCase();
      if (short === q || name === q) s = 100;
      else if (name.startsWith(q) || short.startsWith(q)) s = 60;
      else if (e.aka.some((a) => a.startsWith(q))) s = 50;
      else if (name.includes(q) || e.aka.some((a) => a.includes(q))) s = 35;
      else if ((e.tags || []).some((t) => t.startsWith(q))) s = 20;
      else if (moods.length && (e.tags || []).some((t) => moods.includes(t))) s = 15;
      else if (e.desc.toLowerCase().includes(q)) s = 10;
    }
    if (s) out.push({ cat, id: e.id, e, s });
  }
  for (const c of COVERAGE) {
    const name = c.name.toLowerCase();
    const s = !q ? 0 : name.includes(q) ? 40 : c.tags.some((t) => t.startsWith(q) || moods.includes(t)) ? 18 : 0;
    if (s && cats.length > 1) out.push({ cat: "coverage", id: c.id, e: { ...c, desc: c.desc }, s });
  }
  return out.sort((a, b) => b.s - a.s).slice(0, limit);
}

// A readable one-line description of a frame spec, for boards, shot lists and prompts.
export function describeSpec(f) {
  const parts = [entry("size", f.size)?.name, entry("angle", f.angle)?.name, entry("view", f.view)?.name];
  if (f.comp && f.comp !== "auto") parts.push(entry("comp", f.comp)?.name);
  if (f.light) parts.push(entry("light", f.light)?.name + " light");
  if (f.move && f.move !== "static") parts.push(entry("move", f.move)?.name);
  return parts.filter(Boolean).join(" · ");
}

export const SOURCES = [
  "https://www.studiobinder.com/blog/ultimate-guide-to-camera-shots/",
  "https://www.videomaker.com/how-to/shooting/your-complete-guide-to-camera-angles/",
  "https://www.studiobinder.com/blog/rules-of-shot-composition-in-film/",
  "https://www.studiobinder.com/blog/film-lighting-techniques/",
  "https://nofilmschool.com/film-lighting-techniques-and-examples",
  "https://masterclass.com/articles/guide-to-camera-moves",
  "https://www.videomaker.com/article/14221-camera-movement-techniques-tilt-pan-zoom-pedestal-dolly-and-truck",
];
