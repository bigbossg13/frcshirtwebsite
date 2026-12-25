# Kai's FRC Shirt Collection

A website version of Kai's FRC/FTC/FLL shirt-trading inventory spreadsheet, with photo
uploads for each shirt. It's a static site (plain HTML/CSS/JS, no build step) backed by
a free Firebase project, so it can be hosted for free on GitHub Pages while still being
a shared catalog everyone who visits can see.

- **Anyone** who visits the site can browse Inventory, Wishlist, and Pending Trades, and
  view shirt photos.
- **Only admins** (accounts you list yourself in Firebase, see step 4) can add, edit, or
  delete items and photos.

## Features

- Search by any mix of team, year, size, type, region, or notes (`2046 hoodie`), and sort by
  team number, name, newest added, or most wanted
- Show only the shirts that are **Available to trade** (Status filter)
- Every tab has its own link, e.g. `#wishlist`
- Group or filter by region and apparel type
- Quick adding: type an FRC or FTC team number and the name and region fill in, tap to pick type, size, and
  year, then use **Save & add another** to keep going
- Wishlist items show how badly they're wanted, e.g. "Want: 9/10"
- Up to 6 photos per shirt, shrunk automatically before upload
- "New" badge on anything added in the last 14 days (the original sheet import doesn't count)
- Contact line at the top of every tab: mentors and alumni can message directly, everyone else
  opens a ticket in the FRC Trading Discord
- **Copy trade offer** button on wishlist items, for pasting into Discord or GroupMe
- **Mark as traded** moves a pending trade into Trade History
- **Export CSV** downloads the inventory as currently filtered
- Dark mode

## 1. Create a free Firebase project

1. Go to the [Firebase console](https://console.firebase.google.com/) and create a new project (Google Analytics is optional, you can skip it).
2. In the project, go to **Build > Firestore Database** and click **Create database**. Start in production mode (the rules file below will handle access control). Pick any region close to you.
3. Go to **Build > Authentication**, click **Get started**, and enable the **Email/Password** sign-in provider.
4. Still in Authentication, go to the **Users** tab and click **Add user** to create your own login.

You don't need Firebase Storage. It requires a billing-enabled (Blaze) plan, so photos are
stored in Firestore instead, which works on the free plan.

## 2. Connect the site to your Firebase project

1. In the Firebase console, click the gear icon > **Project settings**.
2. Under **Your apps**, click the **Web** icon (`</>`) to register a new web app (any nickname is fine, you don't need Firebase Hosting).
3. Copy the `firebaseConfig` object it gives you.
4. Paste those values into [`js/firebase-config.js`](js/firebase-config.js) in this repo, replacing the placeholder `YOUR_...` values. These values are safe to commit — they're public identifiers, not secrets. Access is controlled by the rules files below, not by hiding this config.

## 3. Apply the security rules

These rules let everyone read the catalog but only let admins change it.

In Firebase console > **Firestore Database > Rules**, paste in the contents of [`firestore.rules`](firestore.rules) and click **Publish**.

Or, from your own computer with the Firebase CLI:

```
npm install -g firebase-tools
firebase login
firebase deploy --only firestore:rules
```

## 4. Make yourself an admin

Having a login isn't enough to edit the site. With Email/Password turned on, anyone can
create an account through Firebase's public API, so the rules only trust accounts you list:

1. In **Authentication > Users**, copy the **User UID** of your account.
2. In **Firestore Database > Data**, click **Start collection** and name it `admins`.
3. Paste the UID as the **Document ID**, add any field (e.g. `name` = your name), and save.

Repeat with a new document in `admins` for each extra admin. Delete the document to remove their access.

## 5. Deploy the site with GitHub Pages

1. In this repo on GitHub, go to **Settings > Pages**.
2. Under **Build and deployment**, set **Source** to "Deploy from a branch", pick the branch this site lives on, and folder `/ (root)`.
3. Save. GitHub will give you a URL like `https://<username>.github.io/<repo>/` within a minute or two.

## 6. First-time data import

Once the site is live and you've filled in `js/firebase-config.js`:

1. Open the site and click **Admin Sign In** (top right), and sign in with the admin account from step 4.
2. An **Import Sheet Data** button will appear in the header. Click it once — this copies all the original spreadsheet rows (Inventory, Wishlist, Pending Trades) into your Firestore database. The button disappears after a successful import so it can't be run twice by accident.
3. From here on, use the **+ Add Shirt**, **+ Add Wishlist Item**, and **+ Add Trade** buttons (and **Edit / Photos** on any card) to manage the catalog and attach photos.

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
js/app.js            App logic: auth, Firestore reads/writes, rendering
js/categories.js     Team regions and apparel types used for grouping and filters
js/team-lookup.js    Finds a team's name and region for the add forms
js/teams.json        Every FRC team's name and region, from The Blue Alliance
js/teams-ftc.json    Every FTC team's name and region, from FTCScout
js/images.js         Shrinks photos before upload
js/utils.js          Sorting, CSV export, trade offer text, "New" badge
js/seed-data.js      One-time import data transcribed from the original sheet
firestore.rules      Firestore security rules (paste into Firebase console)
```
