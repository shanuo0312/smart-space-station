using terms from application "System Events"
on containsText(sourceText, expectedText)
  try
    return (sourceText as text) contains expectedText
  on error
    return false
  end try
end containsText

on findNamedElement(rootElement, expectedText, expectedRole)
  try
    set elementRole to role of rootElement
    set elementName to name of rootElement
    set elementDescription to description of rootElement
    if (expectedRole is "" or elementRole is expectedRole) and ((my containsText(elementName, expectedText)) or (my containsText(elementDescription, expectedText))) then return rootElement
  end try
  try
    repeat with childElement in UI elements of rootElement
      set foundElement to my findNamedElement(childElement, expectedText, expectedRole)
      if foundElement is not missing value then return foundElement
    end repeat
  end try
  return missing value
end findNamedElement

on findEditableElement(rootElement)
  try
    set elementRole to role of rootElement
    -- Electron contenteditable nodes do not consistently expose AXEnabled.
    -- Submission is still gated by the enabled Send button and verified after
    -- the click, so role detection is the reliable signal for the composer.
    if elementRole is "AXTextArea" or elementRole is "AXTextField" then return rootElement
  end try
  try
    repeat with childElement in UI elements of rootElement
      set foundElement to my findEditableElement(childElement)
      if foundElement is not missing value then return foundElement
    end repeat
  end try
  return missing value
end findEditableElement

on findEditableInWindow(windowElement)
  set largeSettableElement to missing value
  try
    set allElements to entire contents of windowElement
    repeat with candidateElement in allElements
      try
        set candidateRole to role of candidateElement
        if candidateRole is "AXTextArea" or candidateRole is "AXTextField" then return candidateElement
      end try
      try
        set candidateValue to value of candidateElement as text
        if candidateValue contains "[Smart Space Station" then return candidateElement
      end try
      try
        set valueAttribute to attribute "AXValue" of candidateElement
        set candidateSize to size of candidateElement
        if (settable of valueAttribute) and (item 1 of candidateSize > 400) and (item 2 of candidateSize > 60) then set largeSettableElement to candidateElement
      end try
    end repeat
  end try
  return largeSettableElement
end findEditableInWindow

on firstWindowForProcess(processName)
  tell application "System Events"
    try
      tell process processName
        set largestWindow to missing value
        set largestArea to 0
        repeat with candidateWindow in windows
          try
            set candidateSize to size of candidateWindow
            set candidateArea to (item 1 of candidateSize) * (item 2 of candidateSize)
            if candidateArea > largestArea then
              set largestArea to candidateArea
              set largestWindow to candidateWindow
            end if
          end try
        end repeat
        return largestWindow
      end tell
    on error
      return missing value
    end try
  end tell
  return missing value
end firstWindowForProcess
end using terms from

set desktopTarget to system attribute "SSS_DESKTOP_TARGET"
set promptFilePath to system attribute "SSS_DESKTOP_PROMPT_FILE"
set taskPrompt to read POSIX file promptFilePath as «class utf8»
set codexThreadId to system attribute "SSS_CODEX_THREAD_ID"

if desktopTarget is "codex" then
  set appName to "ChatGPT"
else if desktopTarget is "workbuddy" then
  set appName to "WorkBuddy"
else
  error "Unsupported desktop target"
end if

tell application appName
  try
    reopen
  end try
  activate
end tell
delay 1

tell application "System Events"
  tell process appName
    set frontmost to true
    if desktopTarget is "codex" then
      if codexThreadId is "" then error "Codex project thread was not selected"
      do shell script "/usr/bin/open " & quoted form of ("codex://threads/" & codexThreadId)
      delay 1.5
      set oldClipboard to the clipboard
      set the clipboard to taskPrompt
      keystroke "v" using command down
      delay 0.3
      key code 36
      delay 0.3
      set the clipboard to oldClipboard
    else
      -- WorkBuddy rebuilds its web editor asynchronously and the New Task
      -- control is not always exposed while that transition is happening.
      -- Use it when available, but an existing visible composer is also a
      -- valid dispatch target.
      set appWindow to missing value
      repeat with windowAttempt from 1 to 10
        set appWindow to my firstWindowForProcess(appName)
        if appWindow is not missing value then exit repeat
        delay 0.5
      end repeat
      if appWindow is missing value then error "WorkBuddy window was not available"

      set taskCountControl to my findNamedElement(appWindow, "任务 (", "")
      set initialTaskCountLabel to ""
      try
        set initialTaskCountLabel to name of taskCountControl as text
      end try
      set spaceCountControl to my findNamedElement(appWindow, "空间 (", "")
      set initialSpaceCountLabel to ""
      try
        set initialSpaceCountLabel to name of spaceCountControl as text
      end try

      set newTaskControl to my findNamedElement(appWindow, "新建任务", "")
      if newTaskControl is not missing value then
        try
          click newTaskControl
        end try
      end if

      -- WorkBuddy's Electron tree can take longer than the bridge timeout to
      -- enumerate and can report stale AX values. Use stable window-relative
      -- coordinates and a real HID click instead of scanning the full tree.
      set promptField to missing value
      set keyboardFallback to true
      if keyboardFallback then
        -- WorkBuddy 5.9.3's generic composer is a custom Electron surface
        -- that may omit all editable AX descendants. Focus its stable,
        -- window-relative composer region and use real keyboard input.
        set appWindow to missing value
        repeat with fallbackWindowAttempt from 1 to 6
          set appWindow to my firstWindowForProcess(appName)
          if appWindow is not missing value then exit repeat
          delay 0.5
        end repeat
        if appWindow is missing value then error "WorkBuddy window disappeared before composer input"
        set windowPosition to position of appWindow
        set windowSize to size of appWindow
        set composerX to ((item 1 of windowPosition) + ((item 1 of windowSize) * 0.62)) as integer
        set composerY to ((item 2 of windowPosition) + ((item 2 of windowSize) * 0.48)) as integer
        click at {composerX, composerY}
        delay 0.2
      else
        click promptField
      end if
      keystroke "a" using command down
      set oldClipboard to the clipboard
      set the clipboard to taskPrompt
      keystroke "v" using command down
      delay 0.8
      set the clipboard to oldClipboard

      -- Setting AXValue directly does not fire React's input event. Pasting
      -- above should enable the real send control; refuse to report success
      -- unless WorkBuddy confirms that state.
      if keyboardFallback then
        key code 36
        delay 1

        -- The editor's AXValue is unreliable. WorkBuddy may classify a
        -- project-scoped submission under either Tasks or Spaces, so either
        -- sidebar counter changing is authoritative.
        set taskCreated to false
        repeat with verifyAttempt from 1 to 4
          set verificationWindow to my firstWindowForProcess(appName)
          if verificationWindow is not missing value then
            set currentTaskCountControl to my findNamedElement(verificationWindow, "任务 (", "")
            set currentSpaceCountControl to my findNamedElement(verificationWindow, "空间 (", "")
            try
              set currentTaskCountLabel to name of currentTaskCountControl as text
              set currentSpaceCountLabel to name of currentSpaceCountControl as text
              if (currentTaskCountLabel is not initialTaskCountLabel) or (currentSpaceCountLabel is not initialSpaceCountLabel) then
                set taskCreated to true
                exit repeat
              end if
            end try
          end if
          delay 0.5
        end repeat
        if taskCreated is false then error "WorkBuddy task or space list did not change after Return submission"
      else
        set sendControl to missing value
        repeat with sendAttempt from 1 to 12
          set appWindow to my firstWindowForProcess(appName)
          if appWindow is not missing value then set sendControl to my findNamedElement(appWindow, "发送", "AXButton")
          if sendControl is not missing value then
            if (enabled of sendControl) is true then exit repeat
          end if
          delay 0.5
        end repeat
        if sendControl is missing value then error "WorkBuddy Send control was not found"
        if (enabled of sendControl) is false then error "WorkBuddy Send control stayed disabled after paste"
        set sendPosition to position of sendControl
        set sendSize to size of sendControl
        set sendX to ((item 1 of sendPosition) + ((item 1 of sendSize) / 2)) as integer
        set sendY to ((item 2 of sendPosition) + ((item 2 of sendSize) / 2)) as integer
        click at {sendX, sendY}
        delay 1.5
      end if

      -- A successful submit clears or replaces the composer. If the original
      -- prompt is still present, the click was not accepted.
      if keyboardFallback is false then
        set submitAccepted to true
        try
          set remainingPrompt to value of promptField as text
          if remainingPrompt contains taskPrompt then set submitAccepted to false
        on error
          -- The composer disappearing or being replaced is also a successful
          -- submission signal.
          set submitAccepted to true
        end try
        if submitAccepted is false then error "WorkBuddy did not accept the submitted task"
      end if
    end if
  end tell
end tell

return "DESKTOP_DISPATCHED:" & desktopTarget
