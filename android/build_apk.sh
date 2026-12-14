#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="$SDK/build-tools/35.0.0"
ANDROID_JAR="$SDK/platforms/android-35/android.jar"

BUILD_DIR="$SCRIPT_DIR/build"
KEYSTORE="${NUR_KEYSTORE:-$BUILD_DIR/nur-release.jks}"
KEY_PASS="${NUR_KEY_PASS:-nurrisale2026}"
KEY_ALIAS="nur"

rm -rf "$BUILD_DIR/res.zip" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" \
       "$BUILD_DIR/Nur-unaligned.apk" "$BUILD_DIR/Nur-aligned.apk" "$BUILD_DIR/Nur.apk"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex"

echo "==> 1. Generating Risale-colored Nur icons..."
python3 "$SCRIPT_DIR/generate_icons.py"

echo "==> 2. Compiling Android resources (aapt2 compile)..."
"$BUILD_TOOLS/aapt2" compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res.zip"

echo "==> 3. Linking resources & manifest (aapt2 link)..."
"$BUILD_TOOLS/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -o "$BUILD_DIR/Nur-unaligned.apk" \
  "$BUILD_DIR/res.zip" \
  --auto-add-overlay

echo "==> 4. Compiling Java sources..."
JAVA_FILES=$(find "$SCRIPT_DIR/java" "$BUILD_DIR/gen" -name "*.java")
javac --release 11 -classpath "$ANDROID_JAR" -d "$BUILD_DIR/classes" $JAVA_FILES

echo "==> 5. Converting bytecode to DEX (d8)..."
CLASS_FILES=$(find "$BUILD_DIR/classes" -name "*.class")
"$BUILD_TOOLS/d8" --release --min-api 26 --lib "$ANDROID_JAR" --output "$BUILD_DIR/dex" $CLASS_FILES

echo "==> 6. Packaging classes.dex into APK..."
zip -q -j "$BUILD_DIR/Nur-unaligned.apk" "$BUILD_DIR/dex/classes.dex"

echo "==> 7. Aligning APK (zipalign)..."
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/Nur-unaligned.apk" "$BUILD_DIR/Nur-aligned.apk"

echo "==> 8. Signing APK (apksigner v1+v2+v3)..."
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Nur, OU=Nabe, O=Nabe Dergisi, L=Istanbul, C=TR" >/dev/null 2>&1
fi

"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --ks-key-alias "$KEY_ALIAS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$BUILD_DIR/Nur.apk" \
  "$BUILD_DIR/Nur-aligned.apk"

echo "==> 9. Verifying APK signature..."
"$BUILD_TOOLS/apksigner" verify --verbose "$BUILD_DIR/Nur.apk"

echo "==> Built: $BUILD_DIR/Nur.apk ($(du -h "$BUILD_DIR/Nur.apk" | cut -f1))"
