package com.pipiphone.app;

public final class FilePickerPolicyTest {
    private static void check(boolean value, String caseName) {
        if (!value) throw new AssertionError(caseName);
    }

    public static void main(String[] args) {
        check(!FilePickerPolicy.expectsImage(new String[]{".tar,.json"}), "backup extensions remain raw files");
        check(!FilePickerPolicy.expectsImage(new String[]{"application/json,.csv"}), "memory imports remain raw files");
        check(!FilePickerPolicy.expectsImage(new String[]{"text/csv"}), "text imports remain raw files");
        check(FilePickerPolicy.expectsImage(new String[]{"image/*"}), "image picker is compressed");
        check(FilePickerPolicy.expectsImage(new String[]{" IMAGE/JPEG ", ".jpg"}), "mixed image aliases remain image picks");
        check(!FilePickerPolicy.expectsImage(new String[]{"image/*,.csv"}), "mixed image and document accept is raw file flow");
        check(!FilePickerPolicy.expectsImage(new String[0]), "unspecified input defaults to raw file flow");
        System.out.println("PASS Bug #66 file-picker routing (7 checks)");
    }
}
