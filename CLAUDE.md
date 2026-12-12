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
  react-native-purchases, react-native-mmkv and Sentry are all native modules.
  Use `bun run ios` / `bun run android` to build and install first.
- **Sentry is disabled on simulators.** `Sentry.init` is wrapped in
  `if (Constants.isDevice)` in `app/_layout.tsx`, which is false on a simulator.
  So no events are captured there, and `Sentry.wrap` logs "App Start Span could
  not be finished" on every launch. That warning is expected, not a fault.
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

EAS Workflows are **branch-triggered**, not triggered by merging to `master`.
Workflow files live in `.eas/workflows/`.

Cutting a release means pushing `master` to a release branch. Both release
workflows **build and submit to the store in one go** — there is no build-only
step to inspect first.

| Workflow              | Trigger                  | Jobs                                                        |
| --------------------- | ------------------------ | ----------------------------------------------------------- |
| `release-ios.yml`     | push → `release-ios`     | iOS production build → submit to App Store Connect          |
| `release-android.yml` | push → `release-android` | Android production build → submit to Google Play (internal) |
| `deploy-web.yml`      | push → `master`          | Deploy web to EAS Hosting (production)                      |
| `preview.yml`         | pull request             | Web preview URL (no native builds: those cost EAS minutes)  |

Native builds of a PR no longer run on EAS. Launchbay builds each `v*` tag locally
(`launchbay tags watch` is set up for this repo; `launchbay build --platform all --ref <tag>` for a
one-off).

**App Store age rating:** the answers to App Store Connect's age-rating questionnaire live in
`store/age-rating.json` (Apple's field names, with the code each answer rests on), and the App
Compliance declarations (China mainland Security Assessment and AIGC) in `store/compliance.json`.
When Apple adds questions or a feature changes, update those files rather than re-investigating the
app.

```bash
git push origin master:release-ios      # cut an iOS release (builds AND submits)
git push origin master:release-android  # cut an Android release (builds AND submits)
```

**Manual workflow trigger:**

```bash
bunx eas-cli@latest workflow:run release-ios.yml      # trigger iOS release manually
bunx eas-cli@latest workflow:run release-android.yml  # trigger Android release manually
bunx eas-cli@latest workflow:run preview.yml          # trigger preview manually
```

**Manual one-off commands:**

```bash
bunx eas-cli@latest build -p ios --profile production          # iOS build only
bunx eas-cli@latest build -p ios --profile production --submit # build + submit
bunx expo export --platform web && bunx eas-cli@latest deploy --prod  # web deploy only
```
