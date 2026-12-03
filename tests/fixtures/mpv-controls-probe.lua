-- Test helper (tests/playerControls.test.ts): clicks the Myflix controls with
-- mpv's "mouse" command, without any window, and prints what happened.
local mp = require 'mp'
local function out(k, v) print('RESULT ' .. k .. '=' .. tostring(v)) end
local function click(x, y, kind) mp.commandv('mouse', x, y, 0, kind or 'single') end
local function send(json) mp.commandv('script-message-to', 'myflix_ui', 'state', json) end
local info = '"info":{"title":"Show","subtitle":"S01 · E03 — T","kind":"episode","hasNext":true}'

mp.register_script_message('myflix', function(a) out('message', a) end)

-- layout at 1920x1080 (scale 1), see myflix_ui.lua
local steps = {
  function()
    send('{' .. info .. ',"skip":false,"card":null}')
    mp.commandv('script-message-to', 'myflix_ui', 'show')
  end,
  function() click(960, 1014) end, -- play/pause
  function() out('pause_after_button', mp.get_property('pause')); click(960, 1014) end,
  function() out('pause_after_button2', mp.get_property('pause')); click(960, 944) end, -- middle of the bar
  function() out('pos_after_bar', math.floor(mp.get_property_number('time-pos') or -1)); mp.set_property_bool('pause', true) end,
  function() click(1064, 1014) end, -- +10 s
  function() out('pos_after_fwd', math.floor(mp.get_property_number('time-pos') or -1)); click(1840, 1014) end, -- tracks menu
  function() click(1600, 823) end, -- subtitles: "Désactivés"
  function() out('sid_after_off', mp.get_property('sid')); click(1840, 1014) end,
  function() click(1600, 869) end, -- subtitles: the file
  function() out('sid_after_pick', mp.get_property('sid')); click(500, 400) end, -- video: play
  function() end, -- (a single click acts after the double-click delay)
  function() out('pause_after_video', mp.get_property('pause')); click(500, 400, 'double') end,
  function() end,
  function() out('fullscreen_after_double', mp.get_property('fullscreen')); out('pause_after_double', mp.get_property('pause')) end,
  function() send('{' .. info .. ',"skip":true,"card":null}') end,
  function() click(1700, 850) end, -- "Passer le générique"
  function() click(79, 57) end, -- close
}
local i = 0
mp.register_event('file-loaded', function()
  mp.add_periodic_timer(0.4, function()
    i = i + 1
    if steps[i] then steps[i]() else mp.commandv('quit') end
  end)
end)
