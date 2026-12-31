#!/bin/sh
# Makes the iPhone and iPad project from the files here. Run: sh build.sh
set -e
cd "$(dirname "$0")"
npm install
[ -d ios ] || npx cap add ios
npx capacitor-assets generate --ios --iconBackgroundColor '#123324' --splashBackgroundColor '#123324'
npx cap sync ios
npx cap open ios
