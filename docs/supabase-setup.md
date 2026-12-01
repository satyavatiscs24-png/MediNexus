# Supabase setup (free tier) for LifeSaver authentication

You need this for real sign-up, verification codes, login and password reset (Phase 3).
It takes about 15 minutes. Menu names in Supabase change from time to time, so if a label differs slightly, look for the closest one.

## 1. Create the project

1. Go to https://supabase.com and sign up (GitHub login is fine).
2. Click **New project**. Choose any name (for example `lifesaver`), set a **database password** (save it somewhere), and pick the region closest to you.
3. Wait for the project to finish setting up (a minute or two).

## 2. Copy your two public values

1. Open **Project Settings > API** (also shown as "API Keys").
2. Copy the **Project URL** (looks like `https://abcdxyz.supabase.co`).
3. Copy the **anon public** key (or the **publishable** key on newer projects). Both are meant to be inside a mobile app. Row Level Security protects the data.

> Never put the **service_role** or **secret** key in the app or in GitHub. It bypasses all security. It only belongs in the backend `.env` later.

## 3. Create the tables

1. Open **SQL Editor > New query**.
2. Open `database/migrations/001_users_and_roles.sql` from this project, copy everything, paste it in, and click **Run**.
3. You should see "Success". Open **Table Editor**: you now have `users` and `user_roles`.

What it does: creates the profile and role tables, turns on Row Level Security, and adds a trigger so every new sign-up automatically gets a profile and the `citizen` role. People can read and edit only their own profile, and nobody can change roles from the app.

## 3b. Emergency requests table (Phase 5)

1. **SQL Editor > New query**, paste all of `database/migrations/002_emergency_requests.sql`, **Run**. It needs migration 001 first.
2. In **Table Editor** you now have `emergency_requests`. Row Level Security is on: each person sees only their own rows.
3. Safe to run again. It only records demo requests; nothing is dispatched.

## 4. Turn on email codes

LifeSaver verifies sign-up and password reset with a 6-digit code sent by email.

1. **Authentication > Sign In / Providers > Email**: make sure Email is enabled and **Confirm email** is **on**.
2. Set the minimum password length to **8** (same page, password settings).
3. **Authentication > Emails (Email Templates)**. Edit two templates so the email shows the code, not only a link:
   - **Confirm signup**: set the body to something like

     ```html
     <h2>Your LifeSaver verification code</h2>
     <p>Enter this code in the app:</p>
     <h1>{{ .Token }}</h1>
     <p>If you did not create an account, ignore this email.</p>
     ```
   - **Reset password**: same idea, with "Your LifeSaver password reset code".
   The important part is `{{ .Token }}`. Without it, the email contains only a link and the app has no code to type.

### Email sending limits (important for demos)

Supabase's built-in email sender is meant for testing. It has a very low hourly limit and may deliver only to the email addresses of your Supabase team members. To let other people sign up (for example in your college demo), connect free custom SMTP:
**Authentication > Emails > SMTP Settings**, using a free plan from a provider such as Resend or Brevo. Check Supabase's current docs for exact limits.

## 5. Mobile (SMS) codes are optional

The Figma screen says "Verify your mobile number". SMS needs a paid or trial SMS provider (for example Twilio) connected under **Authentication > Sign In / Providers > Phone**. The app defaults to **email** codes, which are free.
To switch later, set `EXPO_PUBLIC_OTP_CHANNEL=sms` in `frontend/.env` after the SMS provider works.

## 6. Connect the app

1. In `frontend/`, copy `.env.example` to `.env` (if you have not already).
2. Fill in:

   ```
   EXPO_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR-ANON-OR-PUBLISHABLE-KEY
   EXPO_PUBLIC_OTP_CHANNEL=email
   EXPO_PUBLIC_DEFAULT_DIAL_CODE=+91
   ```
3. For real testing set `EXPO_PUBLIC_DEV_BYPASS_AUTH=false`. (`true` lets you open every screen without logging in, for previews only.)
4. Restart with a cleared cache so the new values load:

   ```bash
   npx expo start -c
   ```

## 7. Test the whole flow

1. Open the app: splash, then Welcome.
2. **Get Started**, fill in the sign-up form, tap **Create Account**.
3. Check your email for the 6-digit code, enter it, tap **Verify OTP**. You should reach "A safer tomorrow starts here."
4. **Continue to Login**, log in. You land on Home and the greeting shows your first name.
5. In Supabase **Table Editor > users**, your row should exist, and **user_roles** should show `citizen`.
6. Open **Profile**: your name, email and "Citizen" role come from the `users` and `user_roles` tables. Tap **Log out** to return to Login.
7. Test **Forgot Password**: email, code, new password, success, then log in with the new password.

## 8. Test the emergency request flow (Phase 5)

1. Home > **Request Ambulance** > choose a type > **Continue**.
2. Choose a pickup location (phone location, or type an address), fill the details, tap **Confirm & Request Ambulance**.
3. You see "Request created". In Supabase **Table Editor > emergency_requests** the row exists with status `submitted`.
4. Open **My Requests**, open the request, tap **Cancel request** and confirm. The row becomes `cancelled`.

## Common problems

| Symptom | Likely cause |
|---|---|
| "Sign-in is not set up yet" | `.env` values missing, or the app was not restarted with `npx expo start -c` |
| No email arrives | Built-in sender limit or team-only delivery. Check spam, wait, or set up custom SMTP |
| Email has a link but no code | The template is missing `{{ .Token }}` |
| "Your Supabase project is not sending verification codes" | **Confirm email** is off |
| "That code doesn't match or has expired" | Wrong digits, or the code is old. Tap **Resend code** and use the newest email |
| "The emergency_requests table is missing" | Migration 002 was not run |
| "You already have an active request" | One active request per person. Cancel it or open it from My Requests |
| Sign-up works but `users` table is empty | The SQL in step 3 was not run, or it errored. Run it again and read the message |

## Security notes

- The role is always set to `citizen` by the database trigger. It is never read from what the app sends.
- Never commit `.env`. It is already in `.gitignore`.
- Using SMS later can cost money per message. Email codes are free within the limits above.
