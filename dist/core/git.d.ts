export interface GitOptions {
    timeout?: number;
}
export declare function tryGit(directory: string, args: string[], { timeout }?: GitOptions): string | undefined;
export declare function git(directory: string, args: string[], options?: GitOptions): string;
export declare const isAbsolute: (path: string) => boolean;
