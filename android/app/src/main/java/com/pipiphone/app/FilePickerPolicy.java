package com.pipiphone.app;

import java.util.Locale;

/** Classifies WebView chooser inputs before native compression is considered. */
final class FilePickerPolicy {
    private FilePickerPolicy() {}

    static boolean expectsImage(String[] acceptTypes) {
        boolean image = false;
        boolean other = false;
        if (acceptTypes == null) return false;
        for (String group : acceptTypes) {
            for (String entry : group.split(",")) {
                String type = entry.trim().toLowerCase(Locale.ROOT);
                if (type.isEmpty()) continue;
                if (type.startsWith(".")) {
                    String extension = type.substring(1);
                    if (extension.equals("jpg") || extension.equals("jpeg") || extension.equals("png")
                            || extension.equals("gif") || extension.equals("webp") || extension.equals("heic")
                            || extension.equals("heif") || extension.equals("avif") || extension.equals("bmp")
                            || extension.equals("tif") || extension.equals("tiff")) image = true;
                    else other = true;
                } else if (type.startsWith("image/")) image = true;
                else other = true;
            }
        }
        return image && !other;
    }
}
