/** Run a command with arguments after the executable name. Returns a process exit code. */
export function main(argv: string[], say?: (message: string) => void): Promise<number>
