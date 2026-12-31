Just Euchre 1.5.0 store folders

itch/     just-euchre-itch.zip is finished. Upload it on itch.io and tick "This file will be played in the browser".
android/  Needs Node 22 or newer and Android Studio. Run: sh build.sh
          Then in Android Studio: Build > Generate Signed App Bundle. Keep the signing key and its password safe.
ios/      Needs a Mac with Xcode 26 or newer and Node 22 or newer. Run: sh build.sh
          Then in Xcode: pick your team under Signing, then Product > Archive.
windows/  Needs a Windows PC with Node. First replace the three REPLACE values in package.json with the ones
          Partner Center shows after you reserve the name. Then run: npm install, then: npm run store

listing.txt and privacy-policy.txt are used by every store. The stores want the privacy policy at a web address.
Each listing/ folder has screenshots; android/listing also has the icon and feature graphic.
The build scripts have not been compiled into finished apps yet.
