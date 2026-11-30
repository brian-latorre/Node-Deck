Option Explicit

Dim shell, fso, scriptDir, repoRoot, venvDir, pythonExe, pythonwExe, entryScript, distIndex, logFile
Dim logStream, venvExists, pythonExists, pythonwExists, entryExists, distExists, missingMsg, cmd

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
venvDir = repoRoot & "\backend\.venv"
pythonExe = repoRoot & "\backend\.venv\Scripts\python.exe"
pythonwExe = repoRoot & "\backend\.venv\Scripts\pythonw.exe"
entryScript = repoRoot & "\backend\run_desktop.py"
distIndex = repoRoot & "\dist\index.html"
logFile = repoRoot & "\launcher_debug.log"

shell.CurrentDirectory = repoRoot

venvExists = fso.FolderExists(venvDir)
pythonExists = fso.FileExists(pythonExe)
pythonwExists = fso.FileExists(pythonwExe)
entryExists = fso.FileExists(entryScript)
distExists = fso.FileExists(distIndex)

' Overwrite launcher_debug.log at the start of every launch with a timestamped pre-flight header
Set logStream = fso.CreateTextFile(logFile, True, False)
logStream.WriteLine "============================================================"
logStream.WriteLine "[" & Now & "] NodeDeck Silent Launcher Pre-flight"
logStream.WriteLine "repoRoot          : " & repoRoot
logStream.WriteLine "CurrentDirectory  : " & shell.CurrentDirectory
logStream.WriteLine "backend\.venv     : " & CStr(venvExists) & " (" & venvDir & ")"
logStream.WriteLine "python.exe        : " & CStr(pythonExists) & " (" & pythonExe & ")"
logStream.WriteLine "pythonw.exe       : " & CStr(pythonwExists) & " (" & pythonwExe & ")"
logStream.WriteLine "run_desktop.py    : " & CStr(entryExists) & " (" & entryScript & ")"
logStream.WriteLine "dist\index.html   : " & CStr(distExists) & " (" & distIndex & ")"
logStream.WriteLine "============================================================"

' Abort explicitly if venv python.exe or run_desktop.py is missing (never fall back to global pythonw.exe)
If (Not pythonExists) Or (Not entryExists) Then
    missingMsg = ""
    If Not pythonExists Then
        logStream.WriteLine "[" & Now & "] [PREFLIGHT ERROR] Missing Python executable: " & pythonExe
        missingMsg = missingMsg & vbCrLf & "- " & pythonExe
    End If
    If Not entryExists Then
        logStream.WriteLine "[" & Now & "] [PREFLIGHT ERROR] Missing desktop entry script: " & entryScript
        missingMsg = missingMsg & vbCrLf & "- " & entryScript
    End If
    logStream.Close
    Set logStream = Nothing

    MsgBox "No se puede iniciar NodeDeck porque faltan archivos requeridos:" & vbCrLf & missingMsg & vbCrLf & vbCrLf & _
           "Revisa launcher_debug.log en:" & vbCrLf & logFile, vbCritical, "NodeDeck - Error de inicio"
    WScript.Quit 1
End If

' Wrap in cmd.exe /c with outer quotes so spaces in paths work and OS stdout/stderr/DLL crashes append to launcher_debug.log
cmd = "cmd.exe /c """"" & pythonExe & """ -u """ & entryScript & """ >> """ & logFile & """ 2>&1"""

logStream.WriteLine "[" & Now & "] [PREFLIGHT OK] Launching hidden desktop process..."
logStream.WriteLine "[" & Now & "] [COMMAND] " & cmd
logStream.Close
Set logStream = Nothing

' 0 = 100% hidden console window, False = do not block launcher
shell.Run cmd, 0, False
