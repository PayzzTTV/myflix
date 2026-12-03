-- Myflix — on-video buttons for the mpv windows opened by Myflix.
--
-- Myflix (main process) tells this script what to show:
--   script-message-to myflix_ui state <json>
--     { "skip": bool,                        -- "Passer le générique"
--       "card": null | {
--         "kind": "countdown" | "still" | "next",
--         "label": "Épisode suivant",
--         "title": "S01 · E03 — Titre",
--         "seconds": 8, "total": 10 } }       -- countdown only
-- and this script answers clicks with the same messages as the keyboard:
--   script-message myflix intro | enter | esc | next | stop
-- Nothing else: no files, no network.

local mp = require 'mp'
local utils = require 'mp.utils'
local options = require 'mp.options'

local opts = { font = 'Avenir Next' }
options.read_options(opts, 'myflix_ui')

-- palette (ASS colours are &HBBGGRR&)
local AMBER = '&H3BA9F0&'
local AMBER_HI = '&H66C7FF&'
local SCREEN = '&HE3ECF2&'
local DIM = '&H8B9AA5&'
local ROOM = '&H0F1114&'
local INK = '&H021A2A&'

local state = { skip = false, card = nil }
local countdown_start = nil -- mp.get_time() when the current countdown value arrived
local buttons = {} -- { {x0,y0,x1,y1, action, id} }
local hover = nil
local pressed = nil
local overlay = mp.create_osd_overlay('ass-events')
local anim = nil

local function esc(s)
  s = tostring(s or '')
  return (s:gsub('\\', '\\\\'):gsub('{', '\\{'):gsub('}', '\\}'):gsub('\n', ' '))
end

-- rounded rectangle as an ASS drawing (absolute coordinates)
local function rrect(x, y, w, h, r)
  r = math.min(r, w / 2, h / 2)
  local k = r * 0.4477 -- 1 - 0.5523: bezier handle for a quarter circle
  local x1, y1 = x + w, y + h
  return string.format(
    'm %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d',
    x + r, y, x1 - r, y,
    x1 - k, y, x1, y + k, x1, y + r, x1, y1 - r,
    x1, y1 - k, x1 - k, y1, x1 - r, y1, x + r, y1,
    x + k, y1, x, y1 - k, x, y1 - r, x, y + r,
    x, y + k, x + k, y, x + r, y)
end

local function shape(drawing, color, alpha, extra)
  return string.format('{\\an7\\pos(0,0)\\bord0\\shad0\\1c%s\\1a&H%02X&%s\\p1}%s{\\p0}', color, alpha, extra or '', drawing)
end

local function text(x, y, an, size, color, s, bold, alpha)
  return string.format('{\\an%d\\pos(%d,%d)\\fn%s\\fs%d\\b%d\\bord0\\shad0\\1c%s\\1a&H%02X&\\q2}%s',
    an, x, y, opts.font, size, bold and 1 or 0, color, alpha or 0, s)
end

local function countdown_left()
  local c = state.card
  if not c or c.kind ~= 'countdown' or not countdown_start then return nil end
  return math.max(0, (c.seconds or 0) - (mp.get_time() - countdown_start))
end

-- A pill button. style: 'primary' (amber), 'ghost' (dark, amber outline), 'quiet' (dark)
local function button(ass, id, action, x, y, w, h, s, label, key, style, progress)
  local hot = hover == id
  local r = h / 2
  if style == 'primary' then
    if progress then
      -- countdown: dim amber track, bright fill shrinking with the time left
      ass[#ass + 1] = shape(rrect(x, y, w, h, r), AMBER, 0x90)
      ass[#ass + 1] = shape(rrect(x, y, w, h, r), hot and AMBER_HI or AMBER, 0x00,
        string.format('\\clip(%d,%d,%d,%d)', x, y, x + math.floor(w * progress), y + h))
    else
      ass[#ass + 1] = shape(rrect(x, y, w, h, r), hot and AMBER_HI or AMBER, 0x00)
    end
  else
    local outline = ''
    if style == 'ghost' and not hot then
      outline = string.format('\\bord%d\\3c%s\\3a&H00&', math.max(2, math.floor(2 * s)), AMBER)
    end
    ass[#ass + 1] = shape(rrect(x, y, w, h, r), hot and AMBER or ROOM, hot and 0x00 or 0x30, outline)
  end
  local fg = (style == 'primary' or hot) and INK or SCREEN
  local fs = math.floor(h * 0.42)
  if key then
    ass[#ass + 1] = text(x + math.floor(h * 0.55), y + h / 2, 4, fs, fg, esc(label), true)
    -- keyboard hint: the key in a small outlined box
    local kfs = math.floor(fs * 0.78)
    local kh = math.floor(h * 0.5)
    local kw = math.max(kh, math.floor(kfs * 0.62 * #key + kh * 0.5))
    local kx, ky = x + w - math.floor(h * 0.4) - kw, y + math.floor((h - kh) / 2)
    ass[#ass + 1] = shape(rrect(kx, ky, kw, kh, math.floor(kh * 0.3)), fg, 0xFF,
      string.format('\\bord%d\\3c%s\\3a&H70&', math.max(1, math.floor(1.5 * s)), fg))
    ass[#ass + 1] = text(kx + kw / 2, ky + kh / 2, 5, kfs, fg, esc(key), true, 0x30)
  else
    ass[#ass + 1] = text(x + w / 2, y + h / 2, 5, fs, fg, esc(label), true)
  end
  buttons[#buttons + 1] = { x, y, x + w, y + h, action, id }
end

local input_on = false
local function update_input()
  if #buttons == 0 then
    if input_on then
      mp.disable_key_bindings('myflix_ui')
      input_on = false
    end
    return
  end
  local x0, y0, x1, y1 = math.huge, math.huge, 0, 0
  for _, b in ipairs(buttons) do
    x0, y0 = math.min(x0, b[1]), math.min(y0, b[2])
    x1, y1 = math.max(x1, b[3]), math.max(y1, b[4])
  end
  mp.set_mouse_area(x0, y0, x1, y1, 'myflix_ui')
  if not input_on then
    mp.enable_key_bindings('myflix_ui', 'allow-hide-cursor+allow-vo-dragging')
    input_on = true
  end
end

local function render()
  buttons = {}
  local w, h = mp.get_osd_size()
  if not w or w <= 0 or h <= 0 then return end
  overlay.res_x, overlay.res_y = w, h
  local s = math.max(0.55, math.min(1.6, h / 1080))
  local margin = math.floor(56 * s)
  local bottom = h - math.floor(150 * s) -- stays clear of mpv's control bar
  local ass = {}

  if state.skip and not state.card then
    local bw, bh = math.floor(360 * s), math.floor(68 * s)
    button(ass, 'skip', 'intro', w - margin - bw, bottom - bh, bw, bh, s, 'Passer le générique', 'I', 'ghost')
  end

  local c = state.card
  if c then
    local cw = math.floor(560 * s)
    local pad = math.floor(26 * s)
    local bh = math.floor(64 * s)
    local gap = math.floor(14 * s)
    local ch = pad + math.floor(30 * s) + math.floor(46 * s) + gap + bh + pad
    local x, y = w - margin - cw, bottom - ch
    ass[#ass + 1] = shape(rrect(x, y, cw, ch, math.floor(18 * s)), ROOM, 0x18)
    local ty = y + pad
    ass[#ass + 1] = text(x + pad, ty, 7, math.floor(24 * s), AMBER, esc(c.label or ''), true)
    ty = ty + math.floor(32 * s)
    if c.title and c.title ~= '' then
      ass[#ass + 1] = text(x + pad, ty, 7, math.floor(34 * s), SCREEN, esc(c.title), true)
    end
    local by = y + ch - pad - bh
    local inner = cw - 2 * pad
    if c.kind == 'countdown' then
      local left = countdown_left() or 0
      local total = math.max(1, c.total or c.seconds or 1)
      local b1 = math.floor(inner * 0.62)
      button(ass, 'go', 'enter', x + pad, by, b1, bh, s,
        string.format('▶  Lancer · %d s', math.ceil(left)), nil, 'primary', left / total)
      button(ass, 'cancel', 'esc', x + pad + b1 + gap, by, inner - b1 - gap, bh, s, 'Annuler', nil, 'quiet')
    elseif c.kind == 'still' then
      local b1 = math.floor(inner * 0.55)
      button(ass, 'go', 'enter', x + pad, by, b1, bh, s, '▶  Continuer', nil, 'primary')
      button(ass, 'stop', 'stop', x + pad + b1 + gap, by, inner - b1 - gap, bh, s, 'Arrêter', nil, 'quiet')
    else
      button(ass, 'go', 'next', x + pad, by, inner, bh, s, '▶  Épisode suivant', 'N', 'primary')
    end
  end

  overlay.data = table.concat(ass, '\n')
  overlay:update()
  update_input()
end

local function hit(x, y)
  for _, b in ipairs(buttons) do
    if x >= b[1] and x <= b[3] and y >= b[2] and y <= b[4] then return b end
  end
  return nil
end

local function set_anim()
  local need = state.card and state.card.kind == 'countdown'
  if need and not anim then
    anim = mp.add_periodic_timer(1 / 30, render)
  elseif not need and anim then
    anim:kill()
    anim = nil
  end
end

mp.set_key_bindings({
  { 'mbtn_left',
    function() -- up (or a single "press" event, which has no separate down)
      local x, y = mp.get_mouse_pos()
      local b = hit(x, y)
      if b and (pressed == nil or pressed == b[6]) then mp.commandv('script-message', 'myflix', b[5]) end
      pressed = nil
    end,
    function() -- down
      local x, y = mp.get_mouse_pos()
      local b = hit(x, y)
      pressed = b and b[6] or nil
    end },
  { 'mbtn_left_dbl', function() end }, -- no fullscreen toggle when clicking fast on a button
}, 'myflix_ui', 'force')

mp.observe_property('mouse-pos', 'native', function(_, pos)
  if not pos then return end
  local b = (pos.hover ~= false) and hit(pos.x, pos.y) or nil
  local id = b and b[6] or nil
  if id ~= hover then
    hover = id
    render()
  end
end)

mp.observe_property('osd-dimensions', 'native', function() render() end)

mp.register_script_message('state', function(json)
  local st = utils.parse_json(json or '')
  if type(st) ~= 'table' then return end
  local card = st.card
  if type(card) ~= 'table' then card = nil end
  local prev = state.card
  if card and card.kind == 'countdown' then
    if not prev or prev.kind ~= 'countdown' or prev.seconds ~= card.seconds then countdown_start = mp.get_time() end
  else
    countdown_start = nil
  end
  state = { skip = st.skip == true, card = card }
  hover = nil
  set_anim()
  render()
end)
