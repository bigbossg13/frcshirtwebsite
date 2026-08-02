# Kai's FRC Shirt Collection

A website version of Kai's FRC/FTC/FLL shirt-trading inventory spreadsheet, with photo
uploads for each shirt. It's a static site (plain HTML/CSS/JS, no build step) backed by
a free Firebase project, so it can be hosted for free on GitHub Pages while still being
a shared catalog everyone who visits can see.

- **Anyone** who visits the site can browse Inventory, Wishlist, and Pending Trades, and
  view shirt photos.
- **Only signed-in admins** (you create these accounts yourself — there's no public
  sign-up form) can add/edit/delete items and upload photos.

## 1. Create a free Firebase project

1. Go to the [Firebase console](https://console.firebase.google.com/) and create a new project (Google Analytics is optional, you can skip it).
2. In the project, go to **Build > Firestore Database** and click **Create database**. Start in production mode (the rules file below will handle access control). Pick any region close to you.
3. Go to **Build > Storage** and click **Get started**. Also start in production mode.
4. Go to **Build > Authentication**, click **Get started**, and enable the **Email/Password** sign-in provider.
5. Still in Authentication, go to the **Users** tab and click **Add user** to create your own admin login (this is the email/password you'll use to sign in on the site — there is intentionally no public registration page).

## 2. Connect the site to your Firebase project

1. In the Firebase console, click the gear icon > **Project settings**.
2. Under **Your apps**, click the **Web** icon (`</>`) to register a new web app (any nickname is fine, you don't need Firebase Hosting).
3. Copy the `firebaseConfig` object it gives you.
4. Paste those values into [`js/firebase-config.js`](js/firebase-config.js) in this repo, replacing the placeholder `YOUR_...` values. These values are safe to commit — they're public identifiers, not secrets. Access is controlled by the rules files below, not by hiding this config.

## 3. Apply the security rules

These rules make the catalog publicly readable but only writable by signed-in users (i.e. you).

1. In Firebase console > **Firestore Database > Rules**, paste in the contents of [`firestore.rules`](firestore.rules) and click **Publish**.
2. In Firebase console > **Storage > Rules**, paste in the contents of [`storage.rules`](storage.rules) and click **Publish**.

`firebase.json`, `.firebaserc`, and `firestore.indexes.json` are also included so you can deploy the same rules from the Firebase CLI instead, if you'd rather not use the console:

```
npm install -g firebase-tools   # or use npx firebase-tools
firebase login
firebase deploy --only firestore:rules,storage:rules,auth
```

(This repo's own Claude Code sessions run in a sandbox whose network policy blocks `firebase login`, so this project was wired up via the Console instead — but there's nothing stopping you from running the CLI yourself locally.)

## 4. Deploy the site with GitHub Pages

1. In this repo on GitHub, go to **Settings > Pages**.
2. Under **Build and deployment**, set **Source** to "Deploy from a branch", pick the branch this site lives on, and folder `/ (root)`.
3. Save. GitHub will give you a URL like `https://<username>.github.io/<repo>/` within a minute or two.

## 5. First-time data import

Once the site is live and you've filled in `js/firebase-config.js`:

1. Open the site and click **Admin Sign In** (top right), and sign in with the account you created in step 1.5.
2. An **Import Sheet Data** button will appear in the header. Click it once — this copies all the original spreadsheet rows (Inventory, Wishlist, Pending Trades) into your Firestore database. The button disappears after a successful import so it can't be run twice by accident.
3. From here on, use the **+ Add Shirt**, **+ Add Wishlist Item**, and **+ Add Trade** buttons (and **Edit / Photo** on any card) to manage the catalog and attach photos.

## Local development

Because the app uses ES module imports, opening `index.html` directly via `file://` won't
work in most browsers. Serve the folder over HTTP instead, e.g.:

```
python3 -m http.server 8000
```

then visit `http://localhost:8000`.

## Project structure

```
index.html          Page markup for all three tabs + modals
css/styles.css       Styling
js/firebase-config.js  Your Firebase project config (fill this in, see step 2)
js/app.js            App logic: auth, Firestore CRUD, image upload, rendering
js/seed-data.js       One-time import data transcribed from the original sheet
firestore.rules       Firestore security rules (paste into Firebase console)
storage.rules          Storage security rules (paste into Firebase console)
```
