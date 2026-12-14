# Task 6: Database Integration and User Authentication

Task 6 is an Express app with a Bootstrap sign-in/register screen and private project-ideas workspace. AOS adds scroll-reveal motion to the interface; motion is disabled when the operating system requests reduced motion.

## Run locally

```powershell
npm install
npm start
```

Open [http://localhost:3006](http://localhost:3006). On the first visit, choose **Create account**. Set a session secret explicitly before running a deployment:

```powershell
$env:SESSION_SECRET = "replace-with-a-long-random-secret-at-least-32-characters"
$env:PORT = "3006"
npm start
```

The local demo generates a temporary session secret when `SESSION_SECRET` is omitted; sessions expire when the process restarts. Production mode requires a secret and serves secure cookies over HTTPS.

## Publish it

The repository's GitHub Pages workflow also publishes a static Task 6 preview at `https://<owner>.github.io/<repository>/task-6/`. Configure **Settings → Pages → Build and deployment → GitHub Actions**, then push the repository. On Pages, the sign-in flow is explicitly a browser-only demo: it does not verify or store passwords, and profiles/ideas are saved only in the visitor's browser storage. Do not enter real credentials or treat this preview as authentication or private storage.

To try the Pages preview locally, run the app and visit `http://localhost:3006/?preview=github-pages`. Remove the query string to use the real Express authentication and API.

The root `render.yaml` Blueprint also defines a `cognifyz-task-6` service. In Render, create a **New → Blueprint** from the repository. The Blueprint generates `SESSION_SECRET` and checks `/healthz`. The free service filesystem is ephemeral; for durable production data, attach persistent storage and replace the in-memory session store with a maintained persistent session store.

## Features

- SQLite database at `data/cognifyz.sqlite` stores user accounts and ideas across server restarts.
- Passwords are hashed with bcrypt (12 rounds); the app never stores plaintext passwords.
- Sign-up validates name, email, and a 10–128 character password with uppercase, lowercase, a number, a symbol, and no spaces.
- Login uses an HTTP-only, SameSite=Lax session cookie with session-ID rotation after authentication.
- Authenticated API writes require a session-bound CSRF token. Rate limiting is enabled for sign-up and login.
- Every ideas endpoint requires authentication; list/read/update/delete queries are scoped to the signed-in user.
- Helmet sets security headers and a content security policy.
- `GET /healthz` returns a service-health response for Render.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Create account and start session |
| `POST` | `/api/auth/login` | Authenticate and start session |
| `GET` | `/api/auth/me` | Return the active user and CSRF token |
| `POST` | `/api/auth/logout` | End session (CSRF protected) |
| `GET` | `/api/ideas` | List ideas for the signed-in user |
| `GET` | `/api/ideas/:id` | Read an owned idea |
| `POST` | `/api/ideas` | Create an idea (CSRF protected) |
| `PUT` | `/api/ideas/:id` | Update an owned idea (CSRF protected) |
| `DELETE` | `/api/ideas/:id` | Delete an owned idea (CSRF protected) |

This is an educational single-process app. The database is persistent, but the default Express session store is in-memory and is not suitable for production or multiple server instances. A production deployment should use a maintained persistent session store, HTTPS, a managed secret, backups, and appropriate operational controls.
