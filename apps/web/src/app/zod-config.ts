import * as z from "zod";

// zod probes for `eval` when a schema is built. The server's content security policy forbids
// eval, and the browser reports the probe as a violation. This module must be imported before
// any module that builds a schema.
z.config({ jitless: true });
