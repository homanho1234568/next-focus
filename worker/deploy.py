#!/usr/bin/env python3
"""Deploy Next Focus account API (Muse zone: worker/): Worker next-focus-auth + D1 next-focus,
routed at nextfocus.homanho.top/api/* (same origin as the Pages site so
HttpOnly cookies work first-party). AUTH_SECRET is generated once into
../.secrets.json (gitignored) and sent as a Worker secret binding;
it is never printed."""
import base64, gzip, json, os, secrets, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # repo root; this script lives in worker/
ZONE_ID = "2dd959fa4d60613eea1d6f53b460acdb"  # homanho.top

def load_secret():
    path = os.path.join(ROOT, ".secrets.json")
    data = {}
    if os.path.exists(path):
        data = json.load(open(path))
    if not data.get("auth_secret"):
        data["auth_secret"] = secrets.token_urlsafe(48)
        with open(path, "w") as f:
            json.dump(data, f)
        os.chmod(path, 0o600)
        print("generated AUTH_SECRET into .secrets.json (gitignored)")
    return data["auth_secret"]

OPTIONAL_SECRETS = {
    "google_client_id": "GOOGLE_CLIENT_ID",
    "google_client_secret": "GOOGLE_CLIENT_SECRET",
    "apple_client_id": "APPLE_CLIENT_ID",
    "apple_team_id": "APPLE_TEAM_ID",
    "apple_key_id": "APPLE_KEY_ID",
    "apple_private_key": "APPLE_PRIVATE_KEY",
}

def main():
    secret = load_secret()
    stored = json.load(open(os.path.join(ROOT, ".secrets.json")))
    extra = [(env_name, stored[key]) for key, env_name in OPTIONAL_SECRETS.items()
             if stored.get(key)]
    print("oauth secrets configured:", [name for name, _ in extra] or "none")
    raw = open(os.path.join(ROOT, "worker", "auth-worker.js"), "rb").read()
    payload = base64.b64encode(gzip.compress(raw)).decode()
    print(f"worker: {len(raw)} bytes, gzip {len(gzip.compress(raw))} bytes")
    code = """
async () => {
  const bin = atob(%s);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  const workerCode = await new Response(new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream('gzip'))).text();
  let list = await cloudflare.request({method:'GET', path:`/accounts/${accountId}/d1/database`, query:{name:'next-focus'}});
  let db = (list.result || [])[0];
  if (!db) {
    const created = await cloudflare.request({method:'POST', path:`/accounts/${accountId}/d1/database`, body:{name:'next-focus'}});
    db = created.result;
  }
  const metadata = {
    main_module: 'worker.js',
    compatibility_date: '2026-01-01',
    keep_bindings: ['secret_text'],
    bindings: [
      {type:'d1', name:'DB', id: db.uuid},
      {type:'secret_text', name:'AUTH_SECRET', text:%s},
      ...%s.map(([name, text]) => ({type:'secret_text', name, text})),
    ],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], {type:'application/json'}));
  form.append('worker.js', new Blob([workerCode], {type:'application/javascript+module'}), 'worker.js');
  const up = await cloudflare.request({method:'PUT', path:`/accounts/${accountId}/workers/scripts/next-focus-auth`, body:form});
  let routeError = null;
  try {
    const routes = await cloudflare.request({method:'GET', path:'/zones/%s/workers/routes'});
    if (!(routes.result || []).some(r => r.pattern === 'nextfocus.homanho.top/api/*'))
      await cloudflare.request({method:'POST', path:'/zones/%s/workers/routes',
        body:{pattern:'nextfocus.homanho.top/api/*', script:'next-focus-auth'}});
  } catch (e) { routeError = String(e && e.message || e); }
  return {db_name: db.name, uploaded: !!(up && up.success), routeError};
}
""" % (json.dumps(payload), json.dumps(secret), json.dumps(extra), ZONE_ID, ZONE_ID)
    r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json",
                        json.dumps({"code": code})], capture_output=True, text=True, timeout=280)
    print(r.stdout[-2000:])
    if r.stderr:
        print("STDERR:", r.stderr[-1000:], file=sys.stderr)
    return r.returncode

if __name__ == "__main__":
    sys.exit(main())
