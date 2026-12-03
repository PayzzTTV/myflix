-- Test helper (tests/playerControls.test.ts): hovers the progress bar of
-- myflix_ui.lua without a window and reports the preview picture it reads.
local mp = require 'mp'
local utils = require 'mp.utils'
local dir = mp.get_opt('probe-thumbs')
local function result(k, v) print('RESULT ' .. k .. '=' .. tostring(v)) end
local function pictures()
  local list = {}
  for _, f in ipairs(utils.readdir(dir, 'files') or {}) do
    if f:match('%.bgra$') then list[#list + 1] = f end -- not the .part being written
  end
  table.sort(list)
  return list
end
local function wait_for(check, then_do)
  local t0 = mp.get_time()
  local timer
  timer = mp.add_periodic_timer(0.05, function()
    if check() or mp.get_time() - t0 > 10 then
      timer:kill()
      then_do()
    end
  end)
end

mp.register_event('file-loaded', function()
  mp.add_timeout(0.5, function()
    mp.commandv('script-message-to', 'myflix_ui', 'show')
    -- 1920x1080 video: the bar runs from x 56 to 1864 at y 944; x 960 is the middle
    mp.commandv('script-message-to', 'myflix_ui', 'hover', '960', '944')
    wait_for(function() return #pictures() >= 1 end, function()
      result('first', table.concat(pictures(), ','))
      local info = utils.file_info(utils.join_path(dir, pictures()[1] or 'none'))
      result('first_bytes', info and info.size or 0)
      -- another place on the bar: a second picture
      mp.commandv('script-message-to', 'myflix_ui', 'hover', '1500', '944')
      wait_for(function() return #pictures() >= 2 end, function()
        result('second', table.concat(pictures(), ','))
        mp.commandv('script-message-to', 'myflix_ui', 'hover', '960', '300')
        mp.add_timeout(0.2, function() mp.command('quit') end)
      end)
    end)
  end)
end)
