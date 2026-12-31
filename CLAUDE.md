# Caliburr

Crowdsourced coffee dial-in app — grinder + bean + brew method recipe database.

## Stack

- **Expo Router** (web + mobile from one codebase)
- **NativeWind v4** (Tailwind CSS for React Native)
- **Supabase** (Postgres + auth + realtime)
- **TanStack Form v1** (`useForm`, `useStore` — `useStore` is a standalone import, not a form method)
- **TypeScript**
- **bun** — always use `bun`/`bunx`, never `npm`/`npx`

## Project Structure

```
app/
  _layout.tsx           — root layout (imports global.css + url-polyfill)
  (tabs)/               — main tab navigation
  (auth)/               — sign in / sign up
  (admin)/              — moderation + analytics (role-gated, web + mobile)
  recipe/new.tsx        — new recipe form
lib/
  supabase.ts           — Supabase client
  types.ts              — shared TypeScript types + label maps
components/
  GrindTape.tsx         — horizontal ruler grind setting selector
  equipment/
    GrinderModal.tsx    — add/edit/review/view grinder modal
    MachineModal.tsx    — add/review/view machine modal
supabase/migrations/    — all schema changes live here
```

## Design System

Coffee-themed Tailwind color palette. Use these instead of generic grays/blacks:

| Token          | Use                                      |
| -------------- | ---------------------------------------- |
| `latte`        | Light mode base, cream backgrounds       |
| `oat`          | Softest backgrounds, cards in light mode |
| `french-press` | Mid-dark surfaces                        |
| `ristretto`    | Dark mode base (primary dark background) |
| `cold-brew`    | Cool dark alternative surfaces           |
| `harvest`      | Warm amber — primary accent, CTAs        |
| `crema`        | Golden — highlights, ratings, stars      |
| `bloom`        | Earthy green — roast/origin tags         |

Default to dark mode using `ristretto` backgrounds with `latte` text.

Always use `style={textInputStyle}` (from `@/lib/styles`) on `TextInput` — this applies `lineHeight: undefined` on iOS only to prevent text clipping, and is a no-op on Android where `lineHeight: undefined` collapses the field.

## Data Model

### Equipment

- `grinders` — brand, model, burr_type, adjustment_type (`stepped` | `stepless` | `micro_stepped`), steps_per_unit, range_min, range_max, verified, created_by
- `brew_machines` — brand, model, machine_type (`espresso` | `super_automatic` | `drip` | `pod`), verified, created_by
- `user_grinders` — user_id, grinder_id, is_default
- `user_brew_machines` — user_id, brew_machine_id, is_default

### Community Verification

- `grinder_verifications` / `machine_verifications` — (equipment_id, user_id) unique pairs
- 5 unique user confirmations trigger a DB function that flips `verified = true`
- The user who created an entry (`created_by`) cannot verify their own entry
- Verified equipment is **read-only** in the UI — users see a details card, not an edit form

### Default equipment

- `is_default` on `user_grinders` and `user_brew_machines` — one per user each
- Starred in the profile screen; auto pre-selected in the new recipe form

### Recipes

- `recipes` — grinder_id, bean_id (optional), brew_machine_id (optional), brew_method, grind_setting (text), dose_g, yield_g, brew_time_s, water_temp_c, ratio, roast_date, roast_level, notes, user_id, upvotes
- `beans` — name, roaster, origin, process, roast_level (optional)

## Key Product Decisions

- **Grind setting** is always stored as free text — normalization across grinder models is not attempted.
- **GrindTape** renders a horizontal ruler for grind setting input. Three modes driven by `adjustment_type`:
  - `stepped` — integer snapping, uses `range_min`/`range_max`
  - `micro_stepped` — N sub-steps per unit (`steps_per_unit`), uses range
  - `stepless` — smooth 0.1-precision, uses range
  - No `snapToInterval` — snapping is done manually after momentum ends so the tape coasts freely
  - Tape freezes updates while text input is focused; syncs on blur
- **Bean is optional** on a recipe — grinder + brew method baselines are valid entries.
- **Aggregation** uses median + IQR (not mean) for grind settings. Outliers flagged at 2 std deviations.
- **Admin interface** is role-gated in Expo Router, not a separate app — works on mobile and web.
- **Equipment modals** follow a search → review → add flow. Unverified items show a 5-step progress bar; verified items are read-only.

## Environment

Copy `.env.local` and fill in:

```
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

## Anonymous usage and errors

`lib/usage.ts` sends both to PostHog with its own library, under a random ID. One PostHog project is
shared by all our apps, so filter by `app` = `caliburr`. Report a handled error with
`captureError(error, { feature, stage })`. Send only what's in `Events`, and never a name, note,
record ID or account, in tags either. `lib/usageClean.ts` removes any error message it doesn't know to
be safe. Keep `app/privacy.tsx` and App Store Connect's privacy answers in step.

The key is in `eas.json`'s production profile, so development builds send nothing and hide the setting.
`lib/usage.web.ts` keeps all of it out of the website. Production builds upload source maps
(`POSTHOG_UPLOAD`), so the Mac that builds needs `bunx hog auth login` once. Native crashes aren't
reported: see Xcode's Organizer and Play Console's vitals.

## Commands

```bash
bun start                          # start dev server
bun run ios                        # run on iOS simulator
bun run android                    # run on Android emulator
bun run web                        # run in browser
bun run tsc                        # type check
bunx supabase db push              # push migrations to remote Supabase
bun run gen:types                  # regenerate lib/database.types.ts from the remote schema
```

**Every migration must be followed by `bun run gen:types`.** `lib/database.types.ts`
is generated and must never be hand-edited — row types in `lib/types.ts` derive from
it, so a stale or edited file silently misdescribes the database. It had drifted
before: `recipes.user_id` had been nullable since April and the app still typed it
as `string`, `last_try_notification_at` was missing entirely, and `image_status` had
been hand-pointed at an unrelated enum.

Generation reads the remote schema, so push the migration first. Docker is not
required.

## Device testing

Argent (simulator/emulator control) is installed per machine, not per repo — run
`npx @swmansion/argent@latest init` if the MCP tools are missing. Its generated
config lives under gitignored paths. What follows is Caliburr-specific and does
not live anywhere argent can tell you about.

- **Bundle id is `coffee.caliburr.app`** — use it with `launch-app` / `restart-app`.
- **A dev build is required; Expo Go will not run this app.** google-signin,
  react-native-purchases and react-native-mmkv are all native modules.
  Use `bun run ios` / `bun run android` to build and install first.
- **`?screenshot=1` changes what the app renders.** `useScreenshotMode` latches
  once any route is opened with it and stays on for the session, making
  `/grinder/[id]` and the recipes tab show fabricated aggregate stats for
  marketing capture. Never take visual-regression baselines with it set, and
  restart the app if it may have latched.
- **Phones are locked to portrait** (`app/_layout.tsx`), so rotation only does
  anything on an iPad or a large Android tablet.
- **`.maestro/` already contains a screenshot pipeline** — flows, framing and a
  runner for store screenshots. Check there before building a new capture flow;
  argent flows are for interaction testing, not marketing shots.

## Deployment

EAS Workflows in `.eas/workflows/` only deploy the web app. Native builds and store uploads run
locally with Launchbay, not on EAS or from GitHub.

| Workflow         | Trigger         | Jobs                                                       |
| ---------------- | --------------- | ---------------------------------------------------------- |
| `deploy-web.yml` | push → `master` | Deploy web to EAS Hosting (production)                     |
| `preview.yml`    | pull request    | Web preview URL (no native builds: those cost EAS minutes) |

**Native releases** (Launchbay; builds get the EAS `production` environment's variables via
`eas env:pull`, and `GOOGLE_SERVICES_FILE` from `launchbay secret`):

```bash
launchbay build --platform all --ref <branch-or-tag>             # build only
launchbay submit --job <id> --notes "..."                        # upload: TestFlight / Play internal
launchbay promote --platform android --to production --version-code <n>
```

`launchbay tags watch` builds each `v*` tag (no upload). Before submitting, launch the release
build on a simulator and an emulator: 1.2.1 passed every build check and crashed on launch because
its builds lacked the EAS environment. App Review submission is done in App Store Connect (the
Launchbay ASC key can't change versions).

**App Store age rating:** the answers to App Store Connect's age-rating questionnaire live in
`store/age-rating.json` (Apple's field names, with the code each answer rests on), and the App
Compliance declarations (China mainland Security Assessment and AIGC) in `store/compliance.json`.
When Apple adds questions or a feature changes, update those files rather than re-investigating the
app.

**Manual workflow trigger:**

```bash
bunx eas-cli@latest workflow:run preview.yml          # trigger preview manually
```

**Manual one-off commands:**

```bash
bunx eas-cli@latest build -p ios --profile production          # iOS build only
bunx eas-cli@latest build -p ios --profile production --submit # build + submit
bunx expo export --platform web && bunx eas-cli@latest deploy --prod  # web deploy only
```

## Desktop admin (`desktop/`)

A Basalt Mac app for working the admin queues with Claude. It is its own package (React Native 0.88, not the phone app's).

```bash
cd desktop && bun install
bun run macos --build   # first time: compiles Hermes and React Native, tens of minutes
bun run macos           # after that
bun run typecheck && bun run test
```

- `server/` is a local bun process the app starts. It holds the admin's Supabase session, loads the queues (`queues.ts`) and runs `claude -p` once per item (`claude.ts`). It reads the Supabase URL and anon key from the root `.env.local`.
- Claude only recommends. It gets web search, page fetching for equipment, and the one image under review, and no database access, because it reads text typed by app users. Decisions go through the same admin edge functions and RLS as `app/admin/`. Never give the server a service-role key.
- For edits and verification Claude gives a verdict and quoted evidence per field. `evidence.ts` fetches each cited page and checks the quote is there (it can't read PDFs), and `settle` in `claude.ts` lowers the confidence when the evidence doesn't hold up. Bulk apply only takes high confidence.
- "Edit values…" is the same thing by hand. On a pending edit it applies the admin's corrected version, then rejects the original, so the person who proposed it gets no verification vote.
- "Apply fixes" corrects unverified equipment by submitting an edit as the admin and approving it through `review-equipment-edit`. So each fix also counts as the admin's vote and sends the usual admin push. If approving fails, the edit stays in the queue. `fixes.ts` validates every value.
- "Merge into…" folds a duplicate into the entry it duplicates through `merge_equipment()` in the database: recipes and saved gear move, then the duplicate is deleted. Only unverified entries can be merged away. A new table that references `grinders` or `brew_machines` has to be added to that function. Its test is `supabase/tests/merge_equipment.sql`, run by hand against a local database.
- Sign-in is Google or Apple in the browser, returning to `http://127.0.0.1:<port>/callback`. Supabase accepts any port on `127.0.0.1`, but rejects `localhost`.
- `react-native-worklets` and `react-native-reanimated` are unused but must stay in `desktop/package.json`. Basalt compiles whichever copy it finds up the tree, and the root's older one does not build.
- To try it without real data, start `fakeSupabase({ port: 8199 })` from `server/fake-supabase.ts` and launch with `EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:8199 CALIBURR_ADMIN_DATA=<temp folder>`.
- Recipes, users, backers and stats are still only in `app/admin/`.
