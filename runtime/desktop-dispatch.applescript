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
      set newTaskControl to my findNamedElement(window 1, "新建任务", "")
      if newTaskControl is missing value then error "WorkBuddy New Task control was not found"
      click newTaskControl
      delay 1
      set promptField to my findEditableElement(window 1)
      if promptField is missing value then error "Desktop prompt field was not found"
      set value of promptField to taskPrompt
      delay 0.3
      key code 36
    end if
  end tell
end tell

return "DESKTOP_DISPATCHED:" & desktopTarget
