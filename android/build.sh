#!/usr/bin/env bash
# Builds Bill Browser for Android without Gradle. Needs ANDROID_HOME with
# platforms;android-34 and build-tools;34.0.0, and a JDK 17+.
# Signing: set BILL_KEYSTORE / BILL_KEYSTORE_PASS / BILL_KEY_ALIAS, else a local debug key is made.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
OUT=build; rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/dex"
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link "$OUT/res.zip" -I "$JAR" --manifest AndroidManifest.xml -A assets \
  --java "$OUT/gen" -o "$OUT/unsigned.apk"
javac -nowarn --release 11 -classpath "$JAR" -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
(cd "$OUT/dex" && zip -qj ../unsigned.apk classes.dex)
"$BT/zipalign" -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
KS="${BILL_KEYSTORE:-$HOME/.android/bill-debug.jks}"; PASS="${BILL_KEYSTORE_PASS:-android}"; ALIAS="${BILL_KEY_ALIAS:-bill}"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass "$PASS" -keypass "$PASS" -alias "$ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Bill Browser" >/dev/null
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --ks-key-alias "$ALIAS" --out "$OUT/Bill-Browser.apk" "$OUT/aligned.apk"
echo "Built $OUT/Bill-Browser.apk"
