package com.pipiphone.app;

/**
 * Embedded host for Android 11+ native floating chat bubbles (Notification.BubbleMetadata).
 * Inherits MainActivity's full authenticated WebView, LocalNodeServer, HMAC intent proof,
 * and direct chat routing while declaring allowEmbedded/resizeableActivity in AndroidManifest.
 */
public final class ChatBubbleActivity extends MainActivity {
    @Override protected boolean isBubbleHost() { return true; }
}
