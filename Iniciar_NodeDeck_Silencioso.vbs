Option Explicit

Dim shell, fso, repoRoot, venvPythonW, venvPython, entryScript, distIndex, batFile, trayArg, argIdx, curArg
Dim http, alive

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

repoRoot = fso.GetParentFolderName(WScript.ScriptFullName)
venvPythonW = repoRoot & "\backend\.venv\Scripts\pythonw.exe"
venvPython = repoRoot & "\backend\.venv\Scripts\python.exe"
entryScript = repoRoot & "\backend\run_desktop.py"
distIndex = repoRoot & "\dist\index.html"
batFile = repoRoot & "\Iniciar_NodeDeck.bat"

trayArg = ""
For argIdx = 0 To WScript.Arguments.Count - 1
    curArg = LCase(Trim(WScript.Arguments(argIdx)))
    If curArg = "--tray" Or curArg = "--start-in-tray" Or curArg = "--minimized" Or curArg = "/tray" Then
        trayArg = " --tray"
    End If
Next

' 1. Instant wake if NodeDeck is already running in tray (zero log lock, zero console)
alive = False
On Error Resume Next
Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
http.SetTimeouts 300, 300, 300, 500
http.Open "GET", "http://127.0.0.1:8765/api/health", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
    alive = True
End If
Err.Clear

If alive Then
    If trayArg = "" Then
        http.Open "POST", "http://127.0.0.1:8765/api/window/focus", False
        http.SetRequestHeader "Content-Type", "application/json"
        http.Send "{}"
    End If
    WScript.Quit 0
End If
On Error GoTo 0

shell.CurrentDirectory = repoRoot

' 2. First run or missing build/venv -> show visible setup progress via Iniciar_NodeDeck.bat
If (Not fso.FolderExists(repoRoot & "\node_modules")) Or (Not fso.FileExists(distIndex)) Or ((Not fso.FileExists(venvPythonW)) And (Not fso.FileExists(venvPython))) Then
    shell.Run "cmd.exe /c """"" & batFile & """" & trayArg & """", 1, False
    WScript.Quit 0
End If

' 3. Already installed -> launch NodeDeck Desktop completely hidden via pythonw.exe (single-writer to launcher_debug.log)
If fso.FileExists(venvPythonW) Then
    shell.Run """" & venvPythonW & """ -u """ & entryScript & """" & trayArg, 0, False
Else
    shell.Run "cmd.exe /c """"" & batFile & """" & trayArg & """", 0, False
End If
