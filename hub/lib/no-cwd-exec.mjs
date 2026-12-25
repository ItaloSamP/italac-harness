// Windows looks for a program in the working folder before PATH, so a cloned project with its own git.exe would have it run.
// Imported, for its effect only, by every module that starts a process; the processes it starts inherit the setting.
process.env.NoDefaultCurrentDirectoryInExePath = '1';

/** Arguments for `where` / `which`. `where` ignores the setting above; the "$PATH:" form leaves the working folder out. */
export const locatorArgs = (binary) => [process.platform === 'win32' ? `$PATH:${binary}` : binary];
