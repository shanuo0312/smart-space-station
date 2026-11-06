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
    set isEnabled to enabled of rootElement
    if isEnabled and (elementRole is "AXTextArea" or elementRole is "AXTextField") then return rootElement
  end try
  try
    repeat with childElement in UI elements of rootElement
      set foundElement to my findEditableElement(childElement)
      if foundElement is not missing value then return foundElement
    end repeat
  end try
  return missing value
end findEditableElement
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

tell application appName to activate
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
      set newTaskControl to my findNamedElement(window 1, "新建任务", "")
      if newTaskControl is not missing value then click newTaskControl

      set promptField to missing value
      repeat with editorAttempt from 1 to 20
        set promptField to my findEditableElement(window 1)
        if promptField is not missing value then exit repeat
        delay 0.5
      end repeat
      if promptField is missing value then error "Desktop prompt field was not found"
      click promptField
      keystroke "a" using command down
      set oldClipboard to the clipboard
      set the clipboard to taskPrompt
      keystroke "v" using command down
      delay 0.8
      set the clipboard to oldClipboard

      -- Setting AXValue directly does not fire React's input event. Pasting
      -- above should enable the real send control; refuse to report success
      -- unless WorkBuddy confirms that state.
      set sendControl to missing value
      repeat with sendAttempt from 1 to 12
        set sendControl to my findNamedElement(window 1, "发送", "AXButton")
        if sendControl is not missing value then
          if (enabled of sendControl) is true then exit repeat
        end if
        delay 0.5
      end repeat
      if sendControl is missing value then error "WorkBuddy Send control was not found"
      if (enabled of sendControl) is false then error "WorkBuddy Send control stayed disabled after paste"
      click sendControl
      delay 1.5

      -- A successful submit clears or replaces the composer. If the original
      -- prompt is still present, the click was not accepted.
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
  end tell
end tell

return "DESKTOP_DISPATCHED:" & desktopTarget
