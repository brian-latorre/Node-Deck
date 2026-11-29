Option Explicit

Dim shell, fso, scriptDir, repoRoot, pythonwExe, entryScript, cmd

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
pythonwExe = repoRoot & "\backend\.venv\Scripts\pythonw.exe"
entryScript = repoRoot & "\backend\run_desktop.py"

If Not fso.FileExists(pythonwExe) Then
    pythonwExe = "pythonw.exe"
End If

shell.CurrentDirectory = repoRoot
cmd = """" & pythonwExe & """ """ & entryScript & """"

' 0 = hidden window (zero console flash), False = do not block launcher
shell.Run cmd, 0, False
