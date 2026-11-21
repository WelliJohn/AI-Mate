using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;

namespace AiMateSandbox
{
    public sealed class SandboxRequest
    {
        public string Executable { get; set; }
        public string[] Arguments { get; set; }
        public string WorkingDirectory { get; set; }
        public Dictionary<string, string> EnvironmentVariables { get; set; }
        public string[] ReadRoots { get; set; }
        public string[] WriteRoots { get; set; }
        public bool AllowNetwork { get; set; }
        public int TimeoutMs { get; set; }
    }

    public sealed class SandboxResult
    {
        public int ExitCode { get; set; }
        public string Stdout { get; set; }
        public string Stderr { get; set; }
        public string Error { get; set; }
    }

    public static class SandboxProcess
    {
        private const string ProfileName = "AIMate.LocalTools";
        private const uint ExtendedStartupInfoPresent = 0x00080000;
        private const uint CreateUnicodeEnvironment = 0x00000400;
        private const uint CreateNoWindow = 0x08000000;
        private const uint CreateSuspended = 0x00000004;
        private const uint StartfUseStdHandles = 0x00000100;
        private const int SecurityCapabilitiesAttribute = 0x00020009;
        private const int HandleListAttribute = 0x00020002;

        [StructLayout(LayoutKind.Sequential)]
        private struct SecurityAttributes
        {
            public int Length;
            public IntPtr SecurityDescriptor;
            public bool InheritHandle;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SidAndAttributes
        {
            public IntPtr Sid;
            public int Attributes;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SecurityCapabilities
        {
            public IntPtr AppContainerSid;
            public IntPtr Capabilities;
            public int CapabilityCount;
            public int Reserved;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct StartupInfo
        {
            public int Size;
            public string Reserved;
            public string Desktop;
            public string Title;
            public int X;
            public int Y;
            public int XSize;
            public int YSize;
            public int XCountChars;
            public int YCountChars;
            public int FillAttribute;
            public uint Flags;
            public short ShowWindow;
            public short Reserved2;
            public IntPtr Reserved3;
            public IntPtr StdInput;
            public IntPtr StdOutput;
            public IntPtr StdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfoEx
        {
            public StartupInfo StartupInfo;
            public IntPtr AttributeList;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInformation
        {
            public IntPtr Process;
            public IntPtr Thread;
            public int ProcessId;
            public int ThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobBasicLimits
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobExtendedLimits
        {
            public JobBasicLimits Basic;
            public IoCounters Io;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("secur32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern int CreateAppContainerProfile(string name, string displayName, string description, IntPtr capabilities, uint capabilityCount, out IntPtr sid);
        [DllImport("secur32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool DeriveAppContainerSid(string name, out IntPtr sid);
        [DllImport("advapi32.dll")]
        private static extern IntPtr FreeSid(IntPtr sid);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previousValue, IntPtr returnSize);
        [DllImport("kernel32.dll")]
        private static extern void DeleteProcThreadAttributeList(IntPtr list);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CreatePipe(out IntPtr readPipe, out IntPtr writePipe, ref SecurityAttributes attributes, uint size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcess(string applicationName, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint creationFlags, IntPtr environment, string currentDirectory, ref StartupInfoEx startupInfo, out ProcessInformation processInformation);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(IntPtr thread);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(IntPtr job, int informationClass, ref JobExtendedLimits information, int informationLength);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

        public static string EnsureProfile()
        {
            IntPtr created;
            int result = CreateAppContainerProfile(ProfileName, "AI Mate Local Tools", "Isolated AI Mate tool processes", IntPtr.Zero, 0, out created);
            if (result < 0 && result != unchecked((int)0x800700B7)) throw new Win32Exception(result);
            if (created != IntPtr.Zero) FreeSid(created);
            IntPtr sid;
            if (!DeriveAppContainerSid(ProfileName, out sid)) throw new Win32Exception(Marshal.GetLastWin32Error());
            try { return new SecurityIdentifier(sid).Value; }
            finally { FreeSid(sid); }
        }

        public static string Run(string json)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
            try { return serializer.Serialize(Execute(serializer.Deserialize<SandboxRequest>(json))); }
            catch (Exception error) { return serializer.Serialize(new SandboxResult { ExitCode = -1, Stdout = "", Stderr = "", Error = error.Message }); }
        }

        private static SandboxResult Execute(SandboxRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.Executable) || !File.Exists(request.Executable)) throw new FileNotFoundException("Sandbox executable was not found.");
            if (!Directory.Exists(request.WorkingDirectory)) throw new DirectoryNotFoundException("Sandbox working directory was not found.");
            var handles = new List<IntPtr>();
            var allocations = new List<IntPtr>();
            IntPtr list = IntPtr.Zero;
            IntPtr appSid = IntPtr.Zero;
            IntPtr job = IntPtr.Zero;
            var process = new ProcessInformation();
            try
            {
                IntPtr stdinRead, stdinWrite, stdoutRead, stdoutWrite, stderrRead, stderrWrite;
                var security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), InheritHandle = true };
                if (!CreatePipe(out stdinRead, out stdinWrite, ref security, 0) || !CreatePipe(out stdoutRead, out stdoutWrite, ref security, 0) || !CreatePipe(out stderrRead, out stderrWrite, ref security, 0)) throw new Win32Exception(Marshal.GetLastWin32Error());
                handles.AddRange(new[] { stdinRead, stdinWrite, stdoutRead, stdoutWrite, stderrRead, stderrWrite });
                SetHandleInformation(stdinWrite, 1, 0);
                SetHandleInformation(stdoutRead, 1, 0);
                SetHandleInformation(stderrRead, 1, 0);
                IntPtr size = IntPtr.Zero;
                InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
                list = Marshal.AllocHGlobal(size);
                if (!InitializeProcThreadAttributeList(list, 2, 0, ref size)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (!DeriveAppContainerSid(ProfileName, out appSid)) throw new Win32Exception(Marshal.GetLastWin32Error());
                var capabilities = new SecurityCapabilities { AppContainerSid = appSid };
                if (request.AllowNetwork)
                {
                    var networkSids = new[] { "S-1-15-3-1", "S-1-15-3-2", "S-1-15-3-3" };
                    capabilities.Capabilities = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SidAndAttributes)) * networkSids.Length);
                    allocations.Add(capabilities.Capabilities);
                    for (int index = 0; index < networkSids.Length; index++)
                    {
                        var network = new SecurityIdentifier(networkSids[index]);
                        var bytes = new byte[network.BinaryLength];
                        network.GetBinaryForm(bytes, 0);
                        var sidMemory = Marshal.AllocHGlobal(bytes.Length);
                        allocations.Add(sidMemory);
                        Marshal.Copy(bytes, 0, sidMemory, bytes.Length);
                        var entry = new SidAndAttributes { Sid = sidMemory, Attributes = 0 };
                        Marshal.StructureToPtr(entry, IntPtr.Add(capabilities.Capabilities, index * Marshal.SizeOf(typeof(SidAndAttributes))), false);
                    }
                    capabilities.CapabilityCount = networkSids.Length;
                }
                var capabilityMemory = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities)));
                allocations.Add(capabilityMemory);
                Marshal.StructureToPtr(capabilities, capabilityMemory, false);
                if (!UpdateProcThreadAttribute(list, 0, (IntPtr)SecurityCapabilitiesAttribute, capabilityMemory, (IntPtr)Marshal.SizeOf(typeof(SecurityCapabilities)), IntPtr.Zero, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
                var inherited = new[] { stdinRead, stdoutWrite, stderrWrite };
                var handleList = Marshal.AllocHGlobal(IntPtr.Size * inherited.Length);
                allocations.Add(handleList);
                for (int index = 0; index < inherited.Length; index++) Marshal.WriteIntPtr(handleList, index * IntPtr.Size, inherited[index]);
                if (!UpdateProcThreadAttribute(list, 0, (IntPtr)HandleListAttribute, handleList, (IntPtr)(IntPtr.Size * inherited.Length), IntPtr.Zero, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
                job = CreateJobObject(IntPtr.Zero, null);
                if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
                var limits = new JobExtendedLimits();
                limits.Basic.LimitFlags = 0x00002000 | 0x00000008 | 0x00000100;
                limits.Basic.ActiveProcessLimit = 64;
                limits.ProcessMemoryLimit = (UIntPtr)(2048UL * 1024 * 1024);
                if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(JobExtendedLimits)))) throw new Win32Exception(Marshal.GetLastWin32Error());
                var startup = new StartupInfoEx();
                startup.StartupInfo.Size = Marshal.SizeOf(typeof(StartupInfoEx));
                startup.StartupInfo.Flags = StartfUseStdHandles;
                startup.StartupInfo.StdInput = stdinRead;
                startup.StartupInfo.StdOutput = stdoutWrite;
                startup.StartupInfo.StdError = stderrWrite;
                startup.AttributeList = list;
                var environment = EnvironmentBlock(request.EnvironmentVariables);
                allocations.Add(environment);
                var command = new StringBuilder(Quote(request.Executable));
                foreach (var argument in request.Arguments ?? new string[0]) command.Append(' ').Append(Quote(argument ?? ""));
                var flags = ExtendedStartupInfoPresent | CreateUnicodeEnvironment | CreateNoWindow | CreateSuspended;
                if (!CreateProcess(request.Executable, command, IntPtr.Zero, IntPtr.Zero, true, flags, environment, request.WorkingDirectory, ref startup, out process)) throw new Win32Exception(Marshal.GetLastWin32Error());
                CloseHandle(stdinRead); handles[0] = IntPtr.Zero;
                CloseHandle(stdinWrite); handles[1] = IntPtr.Zero;
                CloseHandle(stdoutWrite); handles[3] = IntPtr.Zero;
                CloseHandle(stderrWrite); handles[5] = IntPtr.Zero;
                if (!AssignProcessToJobObject(job, process.Process)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (ResumeThread(process.Thread) == uint.MaxValue) throw new Win32Exception(Marshal.GetLastWin32Error());
                var stdoutStream = new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(stdoutRead, true), FileAccess.Read, 4096, false);
                handles[2] = IntPtr.Zero;
                var stderrStream = new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(stderrRead, true), FileAccess.Read, 4096, false);
                handles[4] = IntPtr.Zero;
                using (var stdoutReader = new StreamReader(stdoutStream, Encoding.UTF8))
                using (var stderrReader = new StreamReader(stderrStream, Encoding.UTF8))
                {
                    var stdoutTask = stdoutReader.ReadToEndAsync();
                    var stderrTask = stderrReader.ReadToEndAsync();
                    int timeout = request.TimeoutMs > 0 ? request.TimeoutMs : 120000;
                    bool timedOut = WaitForSingleObject(process.Process, (uint)timeout) != 0;
                    uint exitCode = 124;
                    if (timedOut) TerminateJobObject(job, 124);
                    else
                    {
                        if (!GetExitCodeProcess(process.Process, out exitCode)) throw new Win32Exception(Marshal.GetLastWin32Error());
                        TerminateJobObject(job, exitCode);
                    }
                    return new SandboxResult
                    {
                        ExitCode = timedOut ? 124 : unchecked((int)exitCode),
                        Stdout = stdoutTask.GetAwaiter().GetResult(),
                        Stderr = stderrTask.GetAwaiter().GetResult(),
                        Error = timedOut ? "Command timed out." : ""
                    };
                }
            }
            finally
            {
                if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
                if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
                if (job != IntPtr.Zero) CloseHandle(job);
                foreach (var handle in handles) if (handle != IntPtr.Zero) CloseHandle(handle);
                if (list != IntPtr.Zero) DeleteProcThreadAttributeList(list);
                if (list != IntPtr.Zero) Marshal.FreeHGlobal(list);
                if (appSid != IntPtr.Zero) FreeSid(appSid);
                foreach (var memory in allocations) Marshal.FreeHGlobal(memory);
            }
        }

        private static string Quote(string value)
        {
            if (value.Length > 0 && value.IndexOfAny(new[] { ' ', '\t', '"', '^', '&', '<', '>', '|' }) < 0) return value;
            var result = new StringBuilder("\"");
            int slashes = 0;
            foreach (char character in value)
            {
                if (character == '\\') { slashes++; continue; }
                if (character == '"') { result.Append('\\', slashes * 2 + 1); result.Append('"'); slashes = 0; continue; }
                result.Append('\\', slashes); slashes = 0; result.Append(character);
            }
            result.Append('\\', slashes * 2); result.Append('"');
            return result.ToString();
        }

        private static IntPtr EnvironmentBlock(Dictionary<string, string> values)
        {
            var variables = values ?? new Dictionary<string, string>();
            var content = string.Concat(variables.OrderBy(item => item.Key, StringComparer.OrdinalIgnoreCase).Select(item => item.Key + "=" + item.Value + "\0")) + "\0";
            return Marshal.StringToHGlobalUni(content);
        }
    }
}
