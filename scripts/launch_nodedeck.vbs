Option Explicit

Dim shell, fso, scriptDir, repoRoot, venvDir, pythonExe, pythonwExe, entryScript, distIndex, bootstrapBat, logFile
Dim venvExists, pythonExists, pythonwExists, entryExists, distExists, missingMsg, cmd
Dim trayArg, argIdx, curArg, http, isAlive

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
venvDir = repoRoot & "\backend\.venv"
pythonExe = repoRoot & "\backend\.venv\Scripts\python.exe"
pythonwExe = repoRoot & "\backend\.venv\Scripts\pythonw.exe"
entryScript = repoRoot & "\backend\run_desktop.py"
distIndex = repoRoot & "\dist\index.html"
bootstrapBat = repoRoot & "\Iniciar_NodeDeck.bat"
logFile = repoRoot & "\launcher_debug.log"

trayArg = ""
For argIdx = 0 To WScript.Arguments.Count - 1
    curArg = LCase(Trim(WScript.Arguments(argIdx)))
    If curArg = "--tray" Or curArg = "--start-in-tray" Or curArg = "--minimized" Or curArg = "/tray" Then
        trayArg = " --tray"
    End If
Next

' 1. Instant tray wake: if NodeDeck is already running on 127.0.0.1:8765, focus window & exit cleanly
'    (Never opens launcher_debug.log here, eliminating Windows Permission Denied 800A0046 crashes.)
isAlive = False
On Error Resume Next
Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
http.SetTimeouts 300, 300, 300, 500
http.Open "GET", "http://127.0.0.1:8765/api/health", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
    isAlive = True
End If
Err.Clear

If isAlive Then
    If trayArg = "" Then
        http.Open "POST", "http://127.0.0.1:8765/api/window/focus", False
        http.SetRequestHeader "Content-Type", "application/json"
        http.Send "{}"
    End If
    WScript.Quit 0
End If
On Error GoTo 0

shell.CurrentDirectory = repoRoot

venvExists = fso.FolderExists(venvDir)
pythonExists = fso.FileExists(pythonExe)
pythonwExists = fso.FileExists(pythonwExe)
entryExists = fso.FileExists(entryScript)
distExists = fso.FileExists(distIndex)

' 2. If backend\.venv or dist\index.html is missing, self-bootstrap visibly via Iniciar_NodeDeck.bat
If ((Not pythonwExists) And (Not pythonExists)) Or (Not distExists) Then
    If fso.FileExists(bootstrapBat) Then
        shell.Run "cmd.exe /c """"" & bootstrapBat & """" & trayArg & """", 1, False
        WScript.Quit 0
    End If
End If

If ((Not pythonwExists) And (Not pythonExists)) Or (Not entryExists) Then
    missingMsg = ""
    If (Not pythonwExists) And (Not pythonExists) Then
        missingMsg = missingMsg & vbCrLf & "- " & pythonwExe
    End If
    If Not entryExists Then
        missingMsg = missingMsg & vbCrLf & "- " & entryScript
    End If
    MsgBox "No se puede iniciar NodeDeck porque faltan archivos requeridos:" & vbCrLf & missingMsg & vbCrLf & vbCrLf & _
           "Ejecuta Iniciar_NodeDeck.bat para preparar el entorno automaticamente." & vbCrLf & _
           "Log: " & logFile, vbCritical, "NodeDeck - Error de inicio"
    WScript.Quit 1
End If

' 3. Single-writer launch via venv pythonw.exe (run_desktop.py owns launcher_debug.log exclusively)
If pythonwExists Then
    cmd = """" & pythonwExe & """ -u """ & entryScript & """" & trayArg
Else
    cmd = """" & pythonExe & """ -u """ & entryScript & """" & trayArg
End If

shell.Run cmd, 0, False
