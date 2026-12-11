//! Linux: no memory dumps.
//!
//! After a crash the system would otherwise keep a copy of the program's memory on disk, the open vault and its keys
//! included. Two settings, both passed on to the processes the window starts (which hold whatever is on screen): the
//! core file size limit goes to zero, and the kernel's dump filter is emptied, so that a collector which takes a dump all
//! the same gets no memory contents.
//!
//! Not done, on purpose: `PR_SET_DUMPABLE = 0`. It would also stop other programs of this user reading the memory of the
//! running app, but the desktop portal then refuses the app ("Unable to open /proc/<pid>/root", seen with
//! xdg-desktop-portal 1.22.1), which breaks file dialogs on desktops that use the portal.
//!
//! Called in release builds only; a development build keeps its crash dumps.

#[cfg(target_os = "linux")]
pub fn no_memory_dumps() {
    use rustix::process::{getrlimit, setrlimit, Resource, Rlimit};
    let now = getrlimit(Resource::Core);
    // Neither step is expected to fail. If one does, the app still starts and the other still holds.
    let _ = setrlimit(
        Resource::Core,
        Rlimit {
            current: Some(0),
            ..now
        },
    );
    let _ = std::fs::write("/proc/self/coredump_filter", "0");
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    /// What a program started by this one sees.
    fn started_program_reads(file: &str) -> String {
        let out = std::process::Command::new("cat")
            .arg(file)
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap()
    }

    #[test]
    fn dumps_are_off_here_and_in_started_programs() {
        no_memory_dumps();
        let own = std::fs::read_to_string("/proc/self/coredump_filter").unwrap();
        assert_eq!(own.trim(), "00000000");
        assert_eq!(
            started_program_reads("/proc/self/coredump_filter").trim(),
            "00000000"
        );
        let limits = started_program_reads("/proc/self/limits");
        let core = limits
            .lines()
            .find(|l| l.starts_with("Max core file size"))
            .unwrap();
        assert_eq!(core.split_whitespace().nth(4), Some("0"), "{core}");
    }
}
