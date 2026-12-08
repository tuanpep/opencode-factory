export declare const PLUGIN_PACKAGE_NAME = "opencode-factory";
export declare const PLUGIN_SPECIFIERS: string[];
export declare const DEFAULT_PLUGINS: string[];
export declare const ALL_PLUGINS: string[];
type Json = Record<string, unknown>;
export declare function packageRoot(): string;
export declare function samePath(left: string, right: string): boolean;
export declare function globalConfigDir(): string;
export declare function mergeConfig(dest: Json, template: Json): Json;
/**
 * Parses JSON with comments and trailing commas, as OpenCode reads opencode.jsonc. Reports whether any comment
 * was present, since rewriting the file would drop it. Throws SyntaxError on malformed input.
 */
export declare function parseJsonc(text: string): {
    value: unknown;
    comments: boolean;
};
export interface DestinationOptions {
    destination?: string | undefined;
    scope?: 'project' | 'global';
}
export declare function resolveDestination(directory: string, options?: DestinationOptions): string;
export interface InstallOptions extends DestinationOptions {
    root?: string;
    plugins?: string[] | undefined;
    directory?: string;
    configure?: boolean;
    reconcile?: boolean;
    staleLockMs?: number;
}
export declare function installPlugins(options?: InstallOptions): {
    destination: string;
    plugins: string[];
};
export declare function loadWorkflowTemplate(root?: string): unknown;
export {};
