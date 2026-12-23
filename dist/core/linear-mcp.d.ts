import { z } from 'zod';
declare const identity: z.ZodObject<{
    id: z.ZodUUID;
    identifier: z.ZodString;
    url: z.ZodURL;
}, z.core.$strip>;
export declare function checkLinearIssue({ team, key, token, fetcher }: {
    team: string;
    key: string;
    token: string | undefined;
    fetcher?: typeof fetch;
}): Promise<z.infer<typeof identity>>;
export {};
