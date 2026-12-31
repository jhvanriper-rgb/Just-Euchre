#!/bin/sh
# Makes the Android project from the files here. Run: sh build.sh
set -e
cd "$(dirname "$0")"
npm install
[ -d android ] || npx cap add android
npx capacitor-assets generate --android --iconBackgroundColor '#123324' --splashBackgroundColor '#123324'
npx cap sync android
npx cap open android
