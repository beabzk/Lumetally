#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod dns;
#[cfg(windows)]
mod pipe;

fn main() {
    #[cfg(windows)]
    if let Err(error) = capture::run() {
        eprintln!("Lumetally collector: {error:#}");
        std::process::exit(1);
    }
    #[cfg(not(windows))]
    {
        eprintln!("The Lumetally collector requires Windows 10 or later.");
        std::process::exit(1);
    }
}
