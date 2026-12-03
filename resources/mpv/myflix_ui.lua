-- Myflix — the player controls drawn over the video, in the mpv windows opened by Myflix.
-- (mpv's own controls are turned off with --osc=no; your personal mpv is not touched.)
--
-- Myflix (main process) tells this script what to show:
--   script-message-to myflix_ui state <json>
--     { "info": { "title": "The Big Bang Theory", "subtitle": "S01 · E03 — Titre",
--                 "kind": "episode" | "movie", "hasNext": true },
--       "skip": bool,                        -- "Passer le générique"
--       "card": null | {
--         "kind": "countdown" | "still" | "next",
--         "label": "Épisode suivant",
--         "title": "S01 · E03 — Titre",
--         "seconds": 8, "total": 10 } }       -- countdown only
-- and this script answers clicks with the same messages as the keyboard:
--   script-message myflix intro | enter | esc | next | stop
-- Play/pause, seeking, volume, tracks and fullscreen are plain mpv properties.
-- Previews over the progress bar: a second mpv (no window, no sound) reads one
-- picture of the video being watched into Myflix's temporary folder ("thumbs"
-- option), deleted when the player closes. Nothing else: no other file, no network.

local mp = require 'mp'
local utils = require 'mp.utils'
local options = require 'mp.options'

local opts = { font = '.SF NS', thumbs = '', mpv = '' }
options.read_options(opts, 'myflix_ui')

-- colours (ASS colours are &HBBGGRR&; alpha 00 = opaque, FF = invisible)
local WHITE = '&HFFFFFF&'
local BLACK = '&H000000&'
local GREY = '&HC4C4C4&'

local HIDE_AFTER = 2.5 -- seconds without moving the mouse before the controls fade out
local Q = 4 -- drawings use \p3: coordinates in quarter pixels, for smooth small icons

local info = { title = '', subtitle = '', kind = 'movie', hasNext = false }
local state = { skip = false, card = nil }
local countdown_start = nil -- mp.get_time() when the current countdown value arrived

-- what mpv is doing
local P = { loaded = false, pos = nil, dur = nil, paused = false, volume = 100, mute = false, fs = false, tracks = {}, aid = nil, sid = nil }

local overlay = mp.create_osd_overlay('ass-events')
local buttons = {} -- { x0, y0, x1, y1, id, fn, down }
local hover = nil
local pressed = nil
local mouse = { x = -1, y = -1, inside = false }
local vis = 0 -- 0 hidden .. 1 shown (fade)
local fade = true -- false while drawing what never fades (cards)
local last_activity = -100
local show_until = 0
local last_render = 0
local menu_open = false
local drag = nil -- { move = fn(x), up = fn(x) }
local preview = nil -- seconds shown on the bar while dragging
local zones = { top = 0, bottom = 0 } -- y limits of the control bands (keep them shown when hovered)
local click_timer = nil
local ignore_up_until = 0 -- the button release that ends a double-click is not a click
local down_at = nil
local thumb_drawn = false -- a preview was drawn by the last render

-- ---------------------------------------------------------------------------
-- drawing helpers
-- ---------------------------------------------------------------------------

local function clamp(v, a, b) return math.max(a, math.min(b, v)) end
local function rnd(v) return math.floor(v + 0.5) end
local function A(a)
  if not fade then return a end
  return 255 - rnd((255 - a) * vis)
end

local function esc(s)
  s = tostring(s or '')
  return (s:gsub('\\', '\\\\'):gsub('{', '\\{'):gsub('}', '\\}'):gsub('\n', ' '))
end

local function chars(s)
  local t = {}
  for ch in tostring(s or ''):gmatch('[%z\1-\127\194-\244][\128-\191]*') do t[#t + 1] = ch end
  return t
end

local function ulen(s) return #chars(s) end

local function cut(s, n)
  local t = chars(s)
  if #t <= n then return s end
  return table.concat(t, '', 1, math.max(1, n - 1)) .. '…'
end

local function q(v) return rnd(v * Q) end

local function poly(pts)
  local t = { string.format('m %d %d', q(pts[1]), q(pts[2])) }
  for i = 3, #pts, 2 do t[#t + 1] = string.format('l %d %d', q(pts[i]), q(pts[i + 1])) end
  return table.concat(t, ' ')
end

local function rect(x0, y0, x1, y1) return poly({ x0, y0, x1, y0, x1, y1, x0, y1 }) end

-- rounded rectangle (Bézier corners)
local function rrect(x, y, w, h, r)
  r = math.min(r, w / 2, h / 2)
  local k = r * 0.4477 -- 1 - 0.5523: handle of a quarter circle
  local x1, y1 = x + w, y + h
  return string.format(
    'm %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d l %d %d b %d %d %d %d %d %d',
    q(x + r), q(y), q(x1 - r), q(y),
    q(x1 - k), q(y), q(x1), q(y + k), q(x1), q(y + r), q(x1), q(y1 - r),
    q(x1), q(y1 - k), q(x1 - k), q(y1), q(x1 - r), q(y1), q(x + r), q(y1),
    q(x + k), q(y1), q(x), q(y1 - k), q(x), q(y1 - r), q(x), q(y + r),
    q(x), q(y + k), q(x + k), q(y), q(x + r), q(y))
end

local function circle(cx, cy, r) return rrect(cx - r, cy - r, 2 * r, 2 * r, r) end

-- thick straight line
local function seg(x0, y0, x1, y1, t)
  local dx, dy = x1 - x0, y1 - y0
  local l = math.sqrt(dx * dx + dy * dy)
  if l == 0 then return '' end
  local nx, ny = -dy / l * t / 2, dx / l * t / 2
  return poly({ x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny })
end

-- ring sector; angles in degrees, clockwise on screen, 0 = right, -90 = top
local function arc(cx, cy, ro, ri, a0, a1)
  local n = math.max(6, math.floor(math.abs(a1 - a0) / 6))
  local pts = {}
  for i = 0, n do
    local a = math.rad(a0 + (a1 - a0) * i / n)
    pts[#pts + 1] = cx + ro * math.cos(a)
    pts[#pts + 1] = cy + ro * math.sin(a)
  end
  for i = n, 0, -1 do
    local a = math.rad(a0 + (a1 - a0) * i / n)
    pts[#pts + 1] = cx + ri * math.cos(a)
    pts[#pts + 1] = cy + ri * math.sin(a)
  end
  return poly(pts)
end

local function shape(drawing, color, alpha, extra)
  return string.format('{\\an7\\pos(0,0)\\bord0\\shad0\\1c%s\\1a&H%02X&%s\\p3}%s{\\p0}',
    color, A(alpha), extra or '', drawing)
end

local function text(x, y, an, size, color, s, bold, alpha)
  return string.format('{\\an%d\\pos(%d,%d)\\fn%s\\fs%d\\b%d\\bord0\\shad0\\1c%s\\1a&H%02X&\\q2}%s',
    an, rnd(x), rnd(y), opts.font, rnd(size), bold and 1 or 0, color, A(alpha or 0), esc(s))
end

-- frosted "glass": a dark veil with a light sheen on top
local function glass(ass, d, hot, strong)
  ass[#ass + 1] = shape(d, BLACK, strong and 0x38 or 0x70)
  ass[#ass + 1] = shape(d, WHITE, hot and 0xB4 or 0xE4)
end

-- vertical gradient made of thin black bands
local function gradient(ass, x0, y0, x1, y1, a_top, a_bottom)
  local n = 28
  local hgt = (y1 - y0) / n
  for i = 0, n - 1 do
    local t = (i + 0.5) / n
    t = t * t * (3 - 2 * t) -- smoothstep
    local a = rnd(a_top + (a_bottom - a_top) * t)
    if a < 0xFF then
      ass[#ass + 1] = shape(rect(x0, y0 + i * hgt, x1, y0 + (i + 1) * hgt + 0.25), BLACK, a)
    end
  end
end

local function add_hit(x0, y0, x1, y1, id, fn, down)
  buttons[#buttons + 1] = { x0, y0, x1, y1, id = id, fn = fn, down = down }
end

local function msg(action) return function() mp.commandv('script-message', 'myflix', action) end end

local function clock(t)
  t = math.max(0, math.floor(t or 0))
  local h, m, s = math.floor(t / 3600), math.floor(t / 60) % 60, t % 60
  if h > 0 then return string.format('%d:%02d:%02d', h, m, s) end
  return string.format('%d:%02d', m, s)
end

-- text width estimate (no text measuring in mpv's Lua): good enough for pills
local function text_w(s, size) return ulen(s) * size * 0.5 end

-- ---------------------------------------------------------------------------
-- icons (white, centred on cx, cy)
-- ---------------------------------------------------------------------------

local function icon_play(ass, cx, cy, r, alpha)
  ass[#ass + 1] = shape(poly({ cx - r * 0.42, cy - r * 0.62, cx + r * 0.68, cy, cx - r * 0.42, cy + r * 0.62 }), WHITE, alpha or 0)
end

local function icon_pause(ass, cx, cy, r)
  local bw, bh = r * 0.30, r * 1.2
  ass[#ass + 1] = shape(rrect(cx - r * 0.40 - bw / 2, cy - bh / 2, bw, bh, bw * 0.3), WHITE, 0)
  ass[#ass + 1] = shape(rrect(cx + r * 0.40 - bw / 2, cy - bh / 2, bw, bh, bw * 0.3), WHITE, 0)
end

-- circular arrow with "10" inside; dir -1 = back, 1 = forward
local function icon_skip10(ass, cx, cy, r, t, dir, s)
  local a0, a1 = -90, 215
  if dir > 0 then a0, a1 = -35, 270 end
  ass[#ass + 1] = shape(arc(cx, cy, r, r - t, a0, a1), WHITE, 0)
  local ay = cy - r + t / 2
  local hx = r * 0.42
  if dir < 0 then
    ass[#ass + 1] = shape(poly({ cx - hx, ay, cx + hx * 0.55, ay - hx * 0.85, cx + hx * 0.55, ay + hx * 0.85 }), WHITE, 0)
  else
    ass[#ass + 1] = shape(poly({ cx + hx, ay, cx - hx * 0.55, ay - hx * 0.85, cx - hx * 0.55, ay + hx * 0.85 }), WHITE, 0)
  end
  ass[#ass + 1] = text(cx, cy + r * 0.08, 5, r * 0.82, WHITE, '10', true)
end

local function icon_close(ass, cx, cy, r, t)
  ass[#ass + 1] = shape(seg(cx - r, cy - r, cx + r, cy + r, t), WHITE, 0)
  ass[#ass + 1] = shape(seg(cx - r, cy + r, cx + r, cy - r, t), WHITE, 0)
end

local function icon_fullscreen(ass, cx, cy, r, t, inward)
  local L = r * 0.62
  for _, d in ipairs({ { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } }) do
    local dx, dy = d[1], d[2]
    if inward then
      -- exit fullscreen: corners point to the centre
      local x, y = cx + dx * r * 0.3, cy + dy * r * 0.3
      ass[#ass + 1] = shape(seg(x - dx * t / 2, y, x + dx * L, y, t), WHITE, 0)
      ass[#ass + 1] = shape(seg(x, y - dy * t / 2, x, y + dy * L, t), WHITE, 0)
    else
      local x, y = cx + dx * r, cy + dy * r
      ass[#ass + 1] = shape(seg(x + dx * t / 2, y, x - dx * L, y, t), WHITE, 0)
      ass[#ass + 1] = shape(seg(x, y + dy * t / 2, x, y - dy * L, t), WHITE, 0)
    end
  end
end

local function icon_speaker(ass, x, cy, r, level, muted)
  -- body
  ass[#ass + 1] = shape(poly({ x, cy - r * 0.32, x + r * 0.42, cy - r * 0.32, x + r * 0.95, cy - r * 0.78,
    x + r * 0.95, cy + r * 0.78, x + r * 0.42, cy + r * 0.32, x, cy + r * 0.32 }), WHITE, 0)
  local t = math.max(1.5, r * 0.16)
  local wx = x + r * 0.95
  if muted or level <= 0 then
    local mx = wx + r * 0.75
    ass[#ass + 1] = shape(seg(mx - r * 0.32, cy - r * 0.32, mx + r * 0.32, cy + r * 0.32, t), WHITE, 0)
    ass[#ass + 1] = shape(seg(mx - r * 0.32, cy + r * 0.32, mx + r * 0.32, cy - r * 0.32, t), WHITE, 0)
    return
  end
  ass[#ass + 1] = shape(arc(wx, cy, r * 0.55, r * 0.55 - t, -50, 50), WHITE, 0)
  ass[#ass + 1] = shape(arc(wx, cy, r * 0.95, r * 0.95 - t, -50, 50), WHITE, level > 33 and 0 or 0xA0)
  ass[#ass + 1] = shape(arc(wx, cy, r * 1.35, r * 1.35 - t, -50, 50), WHITE, level > 66 and 0 or 0xA0)
end

-- speech bubble: audio & subtitles
local function icon_bubble(ass, cx, cy, r, t)
  local w, h = r * 2.1, r * 1.5
  local x, y = cx - w / 2, cy - h / 2 - r * 0.1
  ass[#ass + 1] = shape(rrect(x, y, w, h, r * 0.35), WHITE, 0xFF,
    string.format('\\bord%.1f\\3c%s\\3a&H%02X&', t, WHITE, A(0)))
  ass[#ass + 1] = shape(poly({ x + w * 0.28, y + h, x + w * 0.28, y + h + r * 0.5, x + w * 0.52, y + h }), WHITE, 0)
  ass[#ass + 1] = shape(rect(x + w * 0.2, cy - r * 0.22, x + w * 0.62, cy - r * 0.22 + t), WHITE, 0)
  ass[#ass + 1] = shape(rect(x + w * 0.2, cy + r * 0.12, x + w * 0.8, cy + r * 0.12 + t), WHITE, 0)
end

local function icon_next(ass, cx, cy, r, color)
  ass[#ass + 1] = shape(poly({ cx - r * 0.55, cy - r * 0.6, cx + r * 0.35, cy, cx - r * 0.55, cy + r * 0.6 }), color, 0)
  ass[#ass + 1] = shape(rect(cx + r * 0.38, cy - r * 0.6, cx + r * 0.6, cy + r * 0.6), color, 0)
end

local function icon_check(ass, x, cy, r, t, color)
  ass[#ass + 1] = shape(seg(x, cy, x + r * 0.38, cy + r * 0.4, t), color, 0)
  ass[#ass + 1] = shape(seg(x + r * 0.32, cy + r * 0.4, x + r, cy - r * 0.45, t), color, 0)
end

-- ---------------------------------------------------------------------------
-- tracks (audio / subtitles menu)
-- ---------------------------------------------------------------------------

local LANGS = {
  fr = 'Français', fre = 'Français', fra = 'Français', en = 'Anglais', eng = 'Anglais',
  ja = 'Japonais', jpn = 'Japonais', es = 'Espagnol', spa = 'Espagnol', de = 'Allemand', ger = 'Allemand', deu = 'Allemand',
  it = 'Italien', ita = 'Italien', ko = 'Coréen', kor = 'Coréen', pt = 'Portugais', por = 'Portugais',
  ru = 'Russe', rus = 'Russe', zh = 'Chinois', chi = 'Chinois', zho = 'Chinois', ar = 'Arabe', ara = 'Arabe',
  nl = 'Néerlandais', dut = 'Néerlandais', nld = 'Néerlandais', pl = 'Polonais', pol = 'Polonais',
  sv = 'Suédois', swe = 'Suédois', tr = 'Turc', tur = 'Turc', hi = 'Hindi', hin = 'Hindi',
}

local function track_label(t)
  local lang = t.lang and t.lang:lower() or nil
  local label = lang and (LANGS[lang] or t.lang:upper()) or nil
  local title = t.title
  if title and title ~= '' then
    if not label then
      label = title
    elseif title:lower() ~= label:lower() and title:lower() ~= lang then
      label = label .. ' (' .. title .. ')'
    end
  end
  label = label or ('Piste ' .. t.id)
  if t.type == 'audio' then
    local ch = t['demux-channel-count']
    if ch and ch >= 6 then label = label .. (ch >= 8 and ' 7.1' or ' 5.1') end
  elseif t.forced then
    label = label .. ', forcés'
  end
  return cut(label, 30)
end

local function same_id(a, b)
  if a == nil or a == false or a == 'no' then return b == nil or b == false or b == 'no' end
  return tostring(a) == tostring(b)
end

local function close_menu()
  if not menu_open then return end
  menu_open = false
  mp.remove_key_binding('myflix_ui_menu_esc')
end

local render -- forward

local function open_menu()
  menu_open = true
  mp.add_forced_key_binding('ESC', 'myflix_ui_menu_esc', function() close_menu(); render() end)
end

-- ---------------------------------------------------------------------------
-- layout
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- previews over the progress bar
-- ---------------------------------------------------------------------------

local THUMB_ID = 7 -- overlay-add slot
local THUMB_KEEP = 60 -- pictures kept on disk for this file (the oldest are deleted)
local thumb = { cache = {}, order = {}, busy = false, want = nil, shown = nil, n = 0 }

local function thumb_step()
  -- one picture every 2 s for a short video, coarser for a long one (400 at most)
  return math.max(2, math.floor((P.dur or 0) / 400))
end

local function thumb_size(s)
  local vp = mp.get_property_native('video-params')
  local dw, dh = vp and (vp.dw or vp.w), vp and (vp.dh or vp.h)
  if not dw or not dh or dw <= 0 or dh <= 0 then return nil end
  local tw = math.floor(clamp(260 * s, 160, 420) / 2) * 2
  local th = math.floor(tw * dh / dw / 2) * 2
  if th < 40 or th > 600 then return nil end
  return tw, th
end

local function thumb_hide()
  if thumb.shown then
    mp.commandv('overlay-remove', tostring(THUMB_ID))
    thumb.shown, thumb.where = nil, nil
  end
end

local function thumb_reset()
  thumb_hide()
  for _, k in ipairs(thumb.order) do os.remove(thumb.cache[k].file) end
  thumb.cache, thumb.order, thumb.want = {}, {}, nil
end

local function thumb_next()
  local job = thumb.want
  if thumb.busy or not job or thumb.cache[job.key] then return end
  local path = mp.get_property('path')
  if not path or path == '' then return end
  thumb.busy = true
  thumb.n = thumb.n + 1
  local file = utils.join_path(opts.thumbs, string.format('%d.bgra', thumb.n))
  local part = file .. '.part'
  mp.command_native_async({
    name = 'subprocess',
    playback_only = false,
    capture_stdout = true,
    capture_stderr = true,
    args = {
      opts.mpv, '--no-config', '--load-scripts=no', '--msg-level=all=no', '--ytdl=no',
      '--audio=no', '--sub=no', '--hwdec=no', '--vd-lavc-fast', '--vd-lavc-skiploopfilter=all',
      '--hr-seek=no', '--start=' .. string.format('%.1f', job.t), '--frames=1',
      '--vf=lavfi=[scale=' .. job.w .. ':' .. job.h .. ',format=bgra]',
      '--of=rawvideo', '--ovc=rawvideo', '--o=' .. part, '--', path,
    },
  }, function(_, res)
    thumb.busy = false
    local f = io.open(part, 'rb')
    local size = f and f:seek('end') or 0
    if f then f:close() end
    if res and res.status == 0 and size >= job.w * job.h * 4 and os.rename(part, file) then
      thumb.cache[job.key] = { file = file, w = job.w, h = job.h }
      thumb.order[#thumb.order + 1] = job.key
      while #thumb.order > THUMB_KEEP do
        local old = table.remove(thumb.order, 1)
        os.remove(thumb.cache[old].file)
        thumb.cache[old] = nil
      end
    else
      os.remove(part)
      thumb.cache[job.key] = { failed = true }
    end
    if render then render() end
    thumb_next() -- the mouse moved meanwhile
  end)
end

-- Picture at t, shown with its bottom centre at (cx, bottom). Returns its height (0: not yet).
local function thumb_show(ass, t, cx, bottom, x_min, x_max, s)
  if opts.thumbs == '' or opts.mpv == '' then return 0 end
  local tw, th = thumb_size(s)
  if not tw then return 0 end
  local step = thumb_step()
  local tt = math.floor(t / step) * step
  local key = string.format('%d_%dx%d', tt, tw, th)
  local c = thumb.cache[key]
  if not c then
    thumb.want = { key = key, t = tt, w = tw, h = th }
    thumb_next()
  end
  if not c or c.failed then
    -- keep the last picture while the new one is read
    c = thumb.shown and thumb.cache[thumb.shown]
    if not c or c.failed or c.w ~= tw or c.h ~= th then thumb_hide(); return 0 end
    key = thumb.shown
  end
  local x = rnd(clamp(cx - tw / 2, x_min, x_max - tw))
  local y = rnd(bottom - th)
  local b = 3 * s -- white frame around the picture
  ass[#ass + 1] = shape(rrect(x - b, y - b, tw + 2 * b, th + 2 * b, 10 * s), WHITE, 0)
  local where = key .. '@' .. x .. ',' .. y
  if thumb.where ~= where then
    mp.commandv('overlay-add', tostring(THUMB_ID), tostring(x), tostring(y), c.file, '0', 'bgra',
      tostring(c.w), tostring(c.h), tostring(c.w * 4))
    thumb.where = where
  end
  thumb.shown = key
  return th + 2 * b
end

local function osd_size()
  local w, h = mp.get_osd_size()
  if w and w > 0 and h and h > 0 then return w, h end
  -- no window (headless screenshot): draw at the video size
  local vp = mp.get_property_native('video-params')
  if vp and (vp.dw or vp.w) and (vp.dh or vp.h) then return vp.dw or vp.w, vp.dh or vp.h end
  return 0, 0
end

local function seek_to(frac, exact)
  if not P.dur or P.dur <= 0 then return end
  local t = clamp(frac, 0, 1) * P.dur
  preview = t
  mp.commandv('seek', string.format('%.3f', t), exact and 'absolute+exact' or 'absolute+keyframes')
end

local function draw_controls(ass, w, h, s)
  local m = rnd(56 * s)

  if P.paused then ass[#ass + 1] = shape(rect(0, 0, w, h), BLACK, 0xCC) end
  gradient(ass, 0, h - 380 * s, w, h, 0xFF, 0x30)
  gradient(ass, 0, 0, w, 150 * s, 0x90, 0xFF)

  -- top: close (back to Myflix) on the left, volume and fullscreen on the right
  local r = 23 * s
  local ty = 34 * s + r
  local cx = m + r
  glass(ass, circle(cx, ty, r), hover == 'close')
  icon_close(ass, cx, ty, 7.5 * s, 2.6 * s)
  add_hit(cx - r, ty - r, cx + r, ty + r, 'close', msg('stop'))

  local fx = w - m - r
  glass(ass, circle(fx, ty, r), hover == 'fs')
  icon_fullscreen(ass, fx, ty, 9 * s, 2.4 * s, P.fs)
  add_hit(fx - r, ty - r, fx + r, ty + r, 'fs', function() mp.commandv('cycle', 'fullscreen') end)

  local pw, ph = 214 * s, 2 * r
  local px = fx - r - 12 * s - pw
  glass(ass, rrect(px, ty - r, pw, ph, r), hover == 'mute' or hover == 'vol')
  local level = P.mute and 0 or clamp(P.volume or 0, 0, 100)
  icon_speaker(ass, px + 18 * s, ty, 11 * s, level, P.mute)
  add_hit(px, ty - r, px + 64 * s, ty + r, 'mute', function() mp.commandv('cycle', 'mute') end)
  local sx0, sx1 = px + 70 * s, px + pw - 22 * s
  local sh = (hover == 'vol' or drag) and 6 * s or 4 * s
  ass[#ass + 1] = shape(rrect(sx0, ty - sh / 2, sx1 - sx0, sh, sh / 2), WHITE, 0xA8)
  if level > 0 then
    ass[#ass + 1] = shape(rrect(sx0, ty - sh / 2, math.max(sh, (sx1 - sx0) * level / 100), sh, sh / 2), WHITE, 0)
  end
  local function vol_at(x)
    local v = rnd(clamp((x - sx0) / (sx1 - sx0), 0, 1) * 100)
    mp.set_property_number('volume', v)
    if P.mute and v > 0 then mp.set_property_bool('mute', false) end
  end
  add_hit(sx0 - 8 * s, ty - r, px + pw, ty + r, 'vol', nil, function(x)
    vol_at(x)
    return { move = vol_at, up = vol_at }
  end)
  zones.top = ty + r + 24 * s

  -- bottom: title, progress bar, times, transport
  local bar_y = h - 136 * s
  local bx0, bx1 = m, w - m
  zones.bottom = bar_y - 150 * s

  local big, small
  if info.kind == 'episode' then big, small = info.subtitle, info.title
  else big, small = info.title, info.subtitle end
  local maxc = math.max(12, math.floor((w * 0.58) / (44 * s * 0.52)))
  if big and big ~= '' then
    ass[#ass + 1] = text(m, bar_y - 34 * s, 1, 44 * s, WHITE, cut(big, maxc), true)
  end
  if small and small ~= '' then
    ass[#ass + 1] = text(m, bar_y - 34 * s - 54 * s, 1, 26 * s, GREY, cut(small, maxc + 10), true)
  end

  if P.dur and P.dur > 0 then
    local over = hover == 'bar'
    local th = (over or (drag and preview)) and 10 * s or 6 * s
    local pos = preview or P.pos or 0
    local frac = clamp(pos / P.dur, 0, 1)
    ass[#ass + 1] = shape(rrect(bx0, bar_y - th / 2, bx1 - bx0, th, th / 2), WHITE, 0xA8)
    if frac > 0 then
      ass[#ass + 1] = shape(rrect(bx0, bar_y - th / 2, math.max(th, (bx1 - bx0) * frac), th, th / 2), WHITE, 0)
    end
    if over or (drag and preview) then
      local kx = bx0 + (bx1 - bx0) * frac
      ass[#ass + 1] = shape(circle(kx, bar_y, 9 * s), WHITE, 0)
      local tx = over and clamp(mouse.x, bx0, bx1) or kx
      local label = clock((tx - bx0) / (bx1 - bx0) * P.dur)
      if drag and preview then label = clock(preview) end
      local lw, lh = text_w(label, 22 * s) + 26 * s, 36 * s
      local lx = clamp(tx - lw / 2, bx0, bx1 - lw)
      ass[#ass + 1] = shape(rrect(lx, bar_y - 26 * s - lh, lw, lh, lh / 2), WHITE, 0)
      ass[#ass + 1] = text(lx + lw / 2, bar_y - 26 * s - lh / 2, 5, 22 * s, BLACK, label, true)
      if over and not drag and vis >= 0.5 then
        thumb_show(ass, (tx - bx0) / (bx1 - bx0) * P.dur, tx, bar_y - 26 * s - lh - 12 * s, bx0, bx1, s)
        thumb_drawn = true
      end
    end
    local function at(x) return (x - bx0) / (bx1 - bx0) end
    add_hit(bx0 - 6 * s, bar_y - 16 * s, bx1 + 6 * s, bar_y + 16 * s, 'bar', nil, function(x)
      seek_to(at(x), false)
      local last = 0
      return {
        move = function(x2)
          local now = mp.get_time()
          if now - last > 0.08 then last = now; seek_to(at(x2), false) end
          preview = clamp(at(x2), 0, 1) * P.dur
        end,
        up = function(x2) seek_to(at(x2), true); preview = nil end,
      }
    end)
    ass[#ass + 1] = text(bx0, bar_y + 18 * s, 7, 22 * s, GREY, clock(pos), true)
    ass[#ass + 1] = text(bx1, bar_y + 18 * s, 9, 22 * s, GREY, '−' .. clock(P.dur - pos), true)
  end

  local ty2 = h - 66 * s
  local pr = 33 * s
  local pcx = w / 2
  glass(ass, circle(pcx, ty2, pr), hover == 'play', true)
  if P.paused then icon_play(ass, pcx + pr * 0.06, ty2, pr * 0.62) else icon_pause(ass, pcx, ty2, pr * 0.62) end
  add_hit(pcx - pr, ty2 - pr, pcx + pr, ty2 + pr, 'play', function() mp.commandv('cycle', 'pause') end)

  for _, d in ipairs({ -1, 1 }) do
    local id = d < 0 and 'back' or 'fwd'
    local x = pcx + d * 104 * s
    local rr = 27 * s
    if hover == id then glass(ass, circle(x, ty2, rr), true) end
    icon_skip10(ass, x, ty2, 15 * s, 2.6 * s, d, s)
    add_hit(x - rr, ty2 - rr, x + rr, ty2 + rr, id, function() mp.commandv('seek', d * 10, 'relative') end)
  end

  -- right side: audio & subtitles, next episode
  local br = 24 * s
  local bcx = w - m - br
  glass(ass, circle(bcx, ty2, br), hover == 'tracks' or menu_open)
  icon_bubble(ass, bcx, ty2, 11 * s, 2.2 * s)
  add_hit(bcx - br, ty2 - br, bcx + br, ty2 + br, 'tracks', function()
    if menu_open then close_menu() else open_menu() end
  end)
  if info.hasNext and info.kind == 'episode' then
    local label = 'Épisode suivant'
    local nh = 2 * br
    local nw = text_w(label, 22 * s) + 70 * s
    local nx = bcx - br - 12 * s - nw
    glass(ass, rrect(nx, ty2 - br, nw, nh, br), hover == 'next')
    icon_next(ass, nx + 28 * s, ty2, 13 * s, WHITE)
    ass[#ass + 1] = text(nx + 48 * s, ty2, 4, 22 * s, WHITE, label, true)
    add_hit(nx, ty2 - br, nx + nw, ty2 + br, 'next', msg('next'))
  end
end

local function draw_menu(ass, w, h, s)
  local m = rnd(56 * s)
  local audio, subs = {}, { { id = 'no', label = 'Désactivés' } }
  for _, t in ipairs(P.tracks or {}) do
    if t.type == 'audio' then audio[#audio + 1] = { id = t.id, label = track_label(t) }
    elseif t.type == 'sub' then subs[#subs + 1] = { id = t.id, label = track_label(t) } end
  end
  if #audio == 0 then audio[1] = { id = nil, label = 'Aucune piste' } end
  local pad, colw, rowh, head = 18 * s, 330 * s, 46 * s, 50 * s
  local bottom = h - 136 * s - 34 * s -- above the progress bar
  local rows = math.max(#audio, #subs)
  rows = math.min(rows, math.max(2, math.floor((bottom - 40 * s - 2 * pad - head) / rowh)))
  local pw = pad * 3 + colw * 2
  local ph = pad * 2 + head + rows * rowh
  local px, py = w - m - pw, bottom - ph
  glass(ass, rrect(px, py, pw, ph, 20 * s), false, true)
  ass[#ass + 1] = shape(rrect(px, py, pw, ph, 20 * s), BLACK, 0x60)
  add_hit(px, py, px + pw, py + ph, 'menu', function() end)

  local cols = { { title = 'Audio', list = audio, prop = 'aid', cur = P.aid }, { title = 'Sous-titres', list = subs, prop = 'sid', cur = P.sid } }
  for ci, col in ipairs(cols) do
    local cx = px + pad + (ci - 1) * (colw + pad)
    ass[#ass + 1] = text(cx + 14 * s, py + pad + head / 2, 4, 24 * s, WHITE, col.title, true)
    for i = 1, math.min(#col.list, rows) do
      local it = col.list[i]
      local y = py + pad + head + (i - 1) * rowh
      local id = col.prop .. ':' .. tostring(it.id)
      local sel = it.id ~= nil and same_id(it.id, col.cur)
      if hover == id and it.id ~= nil then
        ass[#ass + 1] = shape(rrect(cx, y + 3 * s, colw, rowh - 6 * s, 12 * s), WHITE, 0xD8)
      end
      if sel then icon_check(ass, cx + 14 * s, y + rowh / 2, 13 * s, 2.6 * s, WHITE) end
      ass[#ass + 1] = text(cx + 42 * s, y + rowh / 2, 4, 23 * s, WHITE, it.label, sel, sel and 0 or 0x40)
      if it.id ~= nil then
        add_hit(cx, y, cx + colw, y + rowh, id, function()
          mp.set_property(col.prop, tostring(it.id))
          close_menu()
        end)
      end
    end
  end
end

local function countdown_left()
  local c = state.card
  if not c or c.kind ~= 'countdown' or not countdown_start then return nil end
  return math.max(0, (c.seconds or 0) - (mp.get_time() - countdown_start))
end

-- pill button on a card. style: 'primary' (white) or 'glass'
local function pill(ass, id, fn, x, y, w, h, s, label, style, progress)
  local hot = hover == id
  local r = h / 2
  if style == 'primary' then
    if progress then
      glass(ass, rrect(x, y, w, h, r), false, true)
      ass[#ass + 1] = shape(rrect(x, y, w, h, r), WHITE, hot and 0x00 or 0x10,
        string.format('\\clip(%d,%d,%d,%d)', rnd(x), rnd(y), rnd(x + w * progress), rnd(y + h)))
    else
      ass[#ass + 1] = shape(rrect(x, y, w, h, r), WHITE, hot and 0x00 or 0x10)
    end
  else
    if hot then ass[#ass + 1] = shape(rrect(x, y, w, h, r), WHITE, 0x00)
    else glass(ass, rrect(x, y, w, h, r), false, true) end
  end
  local fg = ((style == 'primary' and not progress) or hot) and BLACK or WHITE
  if progress and style == 'primary' then
    -- label readable on both halves: white over the glass, black over the white fill
    local split = rnd(x + w * progress)
    ass[#ass + 1] = text(x + w / 2, y + h / 2, 5, h * 0.4, WHITE, label, true):gsub('\\q2}', string.format('\\q2\\clip(%d,%d,%d,%d)}', split, rnd(y), rnd(x + w), rnd(y + h)), 1)
    ass[#ass + 1] = text(x + w / 2, y + h / 2, 5, h * 0.4, BLACK, label, true):gsub('\\q2}', string.format('\\q2\\clip(%d,%d,%d,%d)}', rnd(x), rnd(y), split, rnd(y + h)), 1)
  else
    ass[#ass + 1] = text(x + w / 2, y + h / 2, 5, h * 0.4, fg, label, true)
  end
  add_hit(x, y, x + w, y + h, id, fn)
end

local function draw_cards(ass, w, h, s)
  local m = rnd(56 * s)
  local bottom = h - 136 * s - 64 * s
  if state.skip and not state.card then
    local label = 'Passer le générique'
    local bh = 60 * s
    local bw = text_w(label, bh * 0.4) + 64 * s
    pill(ass, 'skip', msg('intro'), w - m - bw, bottom - bh, bw, bh, s, label, 'glass')
  end

  local c = state.card
  if not c then return end
  local cw = 560 * s
  local pad = 24 * s
  local bh = 58 * s
  local gap = 12 * s
  local ch = pad + 28 * s + 44 * s + 18 * s + bh + pad
  local x, y = w - m - cw, bottom - ch
  glass(ass, rrect(x, y, cw, ch, 24 * s), false, true)
  ass[#ass + 1] = shape(rrect(x, y, cw, ch, 24 * s), BLACK, 0x70)
  local ty = y + pad
  ass[#ass + 1] = text(x + pad, ty, 7, 22 * s, GREY, c.label or '', true)
  ty = ty + 30 * s
  if c.title and c.title ~= '' then
    ass[#ass + 1] = text(x + pad, ty, 7, 32 * s, WHITE, cut(c.title, 34), true)
  end
  local by = y + ch - pad - bh
  local inner = cw - 2 * pad
  if c.kind == 'countdown' then
    local left = countdown_left() or 0
    local total = math.max(1, c.total or c.seconds or 1)
    local b1 = rnd(inner * 0.62)
    pill(ass, 'go', msg('enter'), x + pad, by, b1, bh, s, string.format('Lecture dans %d s', math.ceil(left)), 'primary', 1 - left / total)
    pill(ass, 'cancel', msg('esc'), x + pad + b1 + gap, by, inner - b1 - gap, bh, s, 'Annuler', 'glass')
  elseif c.kind == 'still' then
    local b1 = rnd(inner * 0.55)
    pill(ass, 'go', msg('enter'), x + pad, by, b1, bh, s, 'Continuer', 'primary')
    pill(ass, 'stop', msg('stop'), x + pad + b1 + gap, by, inner - b1 - gap, bh, s, 'Arrêter', 'glass')
  else
    pill(ass, 'go', msg('next'), x + pad, by, inner, bh, s, 'Lire l’épisode suivant', 'primary')
  end
end

render = function()
  buttons = {}
  thumb_drawn = false
  local w, h = osd_size()
  if w <= 0 or h <= 0 then return end
  overlay.res_x, overlay.res_y = w, h
  local s = clamp(math.min(h / 1080, w / 1600), 0.5, 1.6)
  local ass = {}
  if P.loaded and vis > 0 then
    fade = true
    draw_controls(ass, w, h, s)
    if vis < 0.5 then buttons = {} end -- fading out: clicks go to the video
  end
  fade = false
  if P.loaded then draw_cards(ass, w, h, s) end
  if P.loaded and menu_open then
    fade = true
    draw_menu(ass, w, h, s)
  end
  fade = true
  if not thumb_drawn then thumb_hide() end
  overlay.data = table.concat(ass, '\n')
  overlay:update()
  last_render = mp.get_time()
end

-- ---------------------------------------------------------------------------
-- visibility
-- ---------------------------------------------------------------------------

local function wanted()
  if not P.loaded then return false end
  if P.paused or menu_open or drag then return true end
  local now = mp.get_time()
  if now < show_until then return true end
  if mouse.inside and (mouse.y < zones.top or mouse.y > zones.bottom) and now - last_activity < 8 then return true end
  return now - last_activity < HIDE_AFTER
end

local function activity()
  last_activity = mp.get_time()
end

local function tick()
  local target = wanted() and 1 or 0
  if vis ~= target then
    if target > vis then vis = math.min(1, vis + 0.25) else vis = math.max(0, vis - 0.12) end
    if vis == 0 then hover = nil end
    render()
  elseif state.card and state.card.kind == 'countdown' then
    render()
  elseif vis > 0 and mp.get_time() - last_render > 0.25 then
    render()
  end
end
mp.add_periodic_timer(1 / 30, tick)

-- ---------------------------------------------------------------------------
-- mouse
-- ---------------------------------------------------------------------------

local function hit(x, y)
  for i = #buttons, 1, -1 do -- last drawn is on top
    local b = buttons[i]
    if x >= b[1] and x <= b[3] and y >= b[2] and y <= b[4] then return b end
  end
  return nil
end

local function toggle_pause()
  activity()
  mp.commandv('cycle', 'pause')
end

local function on_down()
  local x, y = mp.get_mouse_pos()
  down_at = mp.get_time()
  local b = hit(x, y)
  pressed = b and b.id or nil
  if b and b.down then
    drag = b.down(x)
    render()
  end
end

local function on_up()
  local x, y = mp.get_mouse_pos()
  activity()
  if drag then
    local d = drag
    drag = nil
    pressed = nil
    if d.up then d.up(x) end
    render()
    return
  end
  if mp.get_time() < ignore_up_until then
    ignore_up_until = 0
    pressed = nil
    return
  end
  local b = hit(x, y)
  if b then
    if pressed == nil or pressed == b.id then
      if b.fn then
        b.fn()
      elseif b.down then
        -- a click that came without a separate "down" (e.g. a tap on a trackpad)
        local d = b.down(x)
        if d and d.up then d.up(x) end
      end
    end
  elseif menu_open then
    close_menu()
  elseif not down_at or mp.get_time() - down_at < 0.45 then -- a long press is a window drag
    if click_timer then click_timer:kill() end
    click_timer = mp.add_timeout(0.25, function()
      click_timer = nil
      toggle_pause()
    end)
  end
  pressed = nil
  down_at = nil
  render()
end

local function on_dbl()
  local x, y = mp.get_mouse_pos()
  if hit(x, y) then return end -- fast clicks on a button: the second "up" clicks it again
  if click_timer then
    click_timer:kill()
    click_timer = nil
  end
  ignore_up_until = mp.get_time() + 0.5
  mp.commandv('cycle', 'fullscreen')
end

local function wheel(d)
  return function()
    activity()
    mp.commandv('no-osd', 'add', 'volume', d)
  end
end

mp.set_key_bindings({
  { 'mbtn_left', on_up, on_down },
  { 'mbtn_left_dbl', on_dbl },
  { 'wheel_up', wheel(2) },
  { 'wheel_down', wheel(-2) },
}, 'myflix_ui', 'force')

local function update_area()
  local w, h = osd_size()
  if w > 0 and h > 0 then mp.set_mouse_area(0, 0, w, h, 'myflix_ui') end
end
mp.enable_key_bindings('myflix_ui', 'allow-hide-cursor+allow-vo-dragging')

local function on_mouse(pos)
  if not pos then return end
  local moved = pos.x ~= mouse.x or pos.y ~= mouse.y
  mouse.x, mouse.y, mouse.inside = pos.x, pos.y, pos.hover ~= false
  if not mouse.inside and not P.paused then last_activity = -100 end
  if moved and mouse.inside then activity() end
  if drag and drag.move then
    drag.move(pos.x)
    render()
    return
  end
  local b = mouse.inside and hit(pos.x, pos.y) or nil
  local id = b and b.id or nil
  if id ~= hover or id == 'bar' then
    hover = id
    if vis > 0 then render() end
  end
end
mp.observe_property('mouse-pos', 'native', function(_, pos) on_mouse(pos) end)

-- ---------------------------------------------------------------------------
-- mpv state
-- ---------------------------------------------------------------------------

mp.observe_property('osd-dimensions', 'native', function()
  update_area()
  render()
end)
mp.observe_property('time-pos', 'number', function(_, v) P.pos = v end)
mp.observe_property('duration', 'number', function(_, v) P.dur = v end)
mp.observe_property('pause', 'bool', function(_, v)
  P.paused = v == true
  activity()
  render()
end)
mp.observe_property('volume', 'number', function(_, v)
  if v and P.volume and math.abs(v - P.volume) >= 1 then activity() end
  P.volume = v
  if vis > 0 then render() end
end)
mp.observe_property('mute', 'bool', function(_, v)
  P.mute = v == true
  if vis > 0 then render() end
end)
mp.observe_property('fullscreen', 'bool', function(_, v)
  P.fs = v == true
  if vis > 0 then render() end
end)
mp.observe_property('track-list', 'native', function(_, v) P.tracks = v or {} end)
mp.observe_property('aid', 'native', function(_, v) P.aid = v end)
mp.observe_property('sid', 'native', function(_, v) P.sid = v end)

mp.register_event('file-loaded', function()
  thumb_reset() -- pictures of the previous file
  P.loaded = true
  preview = nil
  close_menu()
  show_until = mp.get_time() + 3 -- title visible for a moment when a file starts
  update_area()
  render()
end)
mp.register_event('end-file', function(e)
  if e and e.reason ~= 'eof' then
    P.loaded = false
    close_menu()
    vis = 0
    render()
  end
end)
mp.register_event('seek', function() activity() end)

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
  if type(st.info) == 'table' then
    info = {
      title = tostring(st.info.title or ''),
      subtitle = tostring(st.info.subtitle or ''),
      kind = st.info.kind == 'episode' and 'episode' or 'movie',
      hasNext = st.info.hasNext == true,
    }
  end
  state = { skip = st.skip == true, card = card }
  hover = nil
  render()
end)

-- for checks without a window: show the controls, open the tracks menu
mp.register_script_message('show', function()
  show_until = mp.get_time() + 3600
  vis = 1
  render()
end)
-- the mouse over the video (without a window, mpv never says it is inside)
mp.register_script_message('hover', function(x, y)
  on_mouse({ x = tonumber(x) or 0, y = tonumber(y) or 0, hover = true })
end)
mp.register_script_message('menu', function()
  open_menu()
  render()
end)
