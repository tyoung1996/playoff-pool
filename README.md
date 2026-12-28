# Playoff fantasy pool

A salary-cap NFL playoff pool. Players sign in with Google, build a nine-player team, and follow live standings.
It is a static site for GitHub Pages; Firebase (free Spark plan) handles sign-in and saves teams. Scores come from ESPN's public feeds.

With no Firebase config the site runs in practice mode on last season's playoffs. Add `?demo` to the address to get practice mode any time.

## Set up Firebase (once)

1. Go to https://console.firebase.google.com and create a project. Stay on the free Spark plan. Analytics isn't needed.
2. **Authentication > Get started > Google**: turn it on and save.
3. **Authentication > Settings > Authorized domains**: add your site's domain, for example `yourname.github.io`.
4. **Firestore Database > Create database**: choose production mode and a US location.
5. **Firestore > Rules**: replace everything with the contents of `firestore.rules` and publish.
6. **Firestore > Data**: start a collection named `admins`. Set the document ID to the organizer's Google email in lowercase. Add one field, `addedBy`, with any text. Add a document for each admin.
7. **Project settings > Your apps > Web**: register an app and copy the `firebaseConfig` object into `js/config.js`. These values are not secrets; the rules protect the data.

## Each season

1. **Admin > Setup**: save the pool details, check the 14 playoff teams, and load players.
2. **Admin > Players and prices**: adjust the suggested prices.
3. Set the deadline to the first kickoff, create the invite link, and open picks.
4. After the season, remove last year's teams and corrections before opening the next one.

## Good to know

- Admins can see everyone's picks before the deadline. Other players cannot.
- ESPN's feeds are unofficial. If a score is wrong or missing, use **Admin > Score corrections**.
- Yardage is scored in whole points, with rushing and receiving counted separately.
- Touchdowns on fakes and own-fumble recoveries are listed under Score corrections for a person to decide.

## Develop

    python3 -m http.server 8123
    node --test
