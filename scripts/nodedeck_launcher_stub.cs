using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;

namespace NodeDeckLauncher
{
    internal static class Program
    {
        private const string BaseUrl = "http://127.0.0.1:8765";

        [STAThread]
        private static int Main(string[] args)
        {
            bool startInTray = false;
            for (int i = 0; i < args.Length; i++)
            {
                string arg = (args[i] ?? string.Empty).Trim().ToLowerInvariant();
                if (arg == "--tray" || arg == "--start-in-tray" || arg == "--minimized" || arg == "/tray")
                {
                    startInTray = true;
                    break;
                }
            }

            // 1. Instant wake if NodeDeck is already running in tray (<30ms, zero Python spinup)
            if (IsBackendAlive())
            {
                if (!startInTray)
                {
                    TryWakeExistingWindow();
                }
                return 0;
            }

            string repoRoot = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            string venvPythonW = Path.Combine(repoRoot, "backend", ".venv", "Scripts", "pythonw.exe");
            string venvPython = Path.Combine(repoRoot, "backend", ".venv", "Scripts", "python.exe");
            string entryScript = Path.Combine(repoRoot, "backend", "run_desktop.py");
            string distIndex = Path.Combine(repoRoot, "dist", "index.html");
            string bootstrapBat = Path.Combine(repoRoot, "Iniciar_NodeDeck.bat");

            // 2. First-run / missing build or venv -> run self-bootstrapping batch launcher visibly
            if ((!File.Exists(venvPythonW) && !File.Exists(venvPython)) || !File.Exists(distIndex))
            {
                if (File.Exists(bootstrapBat))
                {
                    var bootPsi = new ProcessStartInfo
                    {
                        FileName = "cmd.exe",
                        Arguments = "/c \"\"" + bootstrapBat + "\"" + (startInTray ? " --tray" : "") + "\"",
                        WorkingDirectory = repoRoot,
                        UseShellExecute = true,
                        WindowStyle = ProcessWindowStyle.Normal
                    };
                    Process.Start(bootPsi);
                    return 0;
                }
            }

            if (!File.Exists(entryScript))
            {
                return 1;
            }

            // 3. Silent native launch using venv pythonw.exe (single-writer to launcher_debug.log)
            string exeToRun = File.Exists(venvPythonW) ? venvPythonW : venvPython;
            string runArgs = "-u \"" + entryScript + "\"" + (startInTray ? " --tray" : "");

            var psi = new ProcessStartInfo
            {
                FileName = exeToRun,
                Arguments = runArgs,
                WorkingDirectory = repoRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            Process.Start(psi);
            return 0;
        }

        private static bool IsBackendAlive()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "/api/health");
                req.Method = "GET";
                req.Timeout = 450;
                req.ReadWriteTimeout = 450;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void TryWakeExistingWindow()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "/api/window/focus");
                req.Method = "POST";
                req.Timeout = 900;
                req.ReadWriteTimeout = 900;
                req.ContentType = "application/json";
                byte[] payload = Encoding.UTF8.GetBytes("{}");
                req.ContentLength = payload.Length;
                using (var stream = req.GetRequestStream())
                {
                    stream.Write(payload, 0, payload.Length);
                }
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    // Focused cleanly
                }
            }
            catch
            {
                // Ignore transient wake errors
            }
        }
    }
}
