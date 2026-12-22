export interface ShadowCandidate {
    head: string;
    fingerprint: string;
    changes: string;
}
export declare function captureShadowCandidate(directory: string, base: string): ShadowCandidate;
