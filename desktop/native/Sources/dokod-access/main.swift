import Darwin
import Foundation

// Part of the Computer component's dokod Computer.app. macOS privacy settings
// judge a process by its responsible program, which is normally the app that
// started it. `exec`
// replaces this process with a program that is responsible for itself, so
// what it and its children access counts against the component's dokod Computer.app,
// whose signature it carries and the one Full Disk Access is granted to.
// `check` reports whether that grant is on.

// Not in the SDK headers; Chromium and LLDB start their helpers the same way.
@_silgen_name("responsibility_spawnattrs_setdisclaim")
private func responsibility_spawnattrs_setdisclaim(_ attributes: UnsafeMutablePointer<posix_spawnattr_t?>,
                                                   _ disclaim: Int32) -> Int32

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

// Keeps the pid, parent, environment and open files: the caller still
// supervises the program and reads its output.
func exec(_ arguments: [String]) -> Never {
    var attributes: posix_spawnattr_t?
    posix_spawnattr_init(&attributes)
    guard posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETEXEC)) == 0,
          responsibility_spawnattrs_setdisclaim(&attributes, 1) == 0 else {
        fail("Could not make \(arguments[0]) responsible for itself")
    }
    var argv = arguments.map { strdup($0) } + [nil]
    var pid: pid_t = 0
    let error = posix_spawn(&pid, arguments[0], nil, &attributes, &argv, environ)
    fail("Could not start \(arguments[0]): \(String(cString: strerror(error)))")
}

// Only Full Disk Access may list these data folders; every account has at
// least one of them.
let protectedFolders = ["Safari", "Mail", "Messages"].map { NSHomeDirectory() + "/Library/" + $0 }

func probe() -> Never {
    var answer = "failed: no protected folder to check"
    for folder in protectedFolders {
        if let directory = opendir(folder) {
            closedir(directory)
            answer = "granted"
            break
        }
        if errno == EPERM || errno == EACCES { answer = "denied" }
    }
    print(answer)
    exit(answer.hasPrefix("failed") ? 1 : 0)
}

func check() -> Never {
    guard let executable = realpath(CommandLine.arguments[0], nil) else { fail("Could not resolve this program's path") }
    let program = String(cString: executable)
    free(executable)
    exec([program, "probe"])
}

let usage = "usage: dokod-access check | dokod-access exec PROGRAM [ARGUMENT...]"
let arguments = Array(CommandLine.arguments.dropFirst())
if arguments == ["check"] { check() }
if arguments == ["probe"] { probe() }
if arguments.count >= 2 && arguments[0] == "exec" { exec(Array(arguments.dropFirst())) }
fail(usage)
