package com.pipiphone.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.os.Build;
import android.media.ExifInterface;
import android.graphics.Movie;
import android.util.Base64;

import com.caoccao.javet.annotations.V8Function;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

/** Bounded, worker-thread image transforms exposed to the local Node runtime. */
public final class LocalImageProcessor {
    private static final int MAX_INPUT_BYTES = 64 * 1024 * 1024;
    private static final long MAX_PIXELS = 100_000_000L;
    private static final long MAX_BITMAP_PIXELS = 4_000_000L;
    private static final int MAX_EDGE = 4096;
    private static final int MAX_MONTAGE_CELL_EDGE = 1024;
    private static final int MAX_MONTAGE_FRAMES = 9;

    @V8Function(name = "inspectImage")
    public String inspectImage(String base64, boolean checkBlack) throws IOException, JSONException {
        byte[] bytes = decodeInput(base64);
        try {
            return inspectForUpload(bytes, checkBlack);
        } catch (ImageInputException error) {
            return new JSONObject().put("error", error.category).toString();
        }
    }

    private static final class ImageInputException extends IOException {
        final String category;
        ImageInputException(String category) {
            super(category);
            this.category = category;
        }
    }

    private static String inspectForUpload(byte[] bytes, boolean checkBlack) throws IOException, JSONException {
        ImageInfo info = inspect(bytes);
        boolean black = false;
        if (checkBlack && !info.animated && (long) info.width * info.height >= 4096) {
            Bitmap bitmap = decodeBitmap(bytes, 32);
            try {
                black = mediaBlackFrame(bitmap);
            } finally {
                bitmap.recycle();
            }
        }
        return new JSONObject().put("width", info.width).put("height", info.height)
                .put("animated", info.animated).put("pages", info.pages).put("black", black).toString();
    }

    @V8Function(name = "makeThumbnail")
    public String makeThumbnail(String base64, int size) throws IOException {
        if (size <= 0 || size > MAX_EDGE) throw new IllegalArgumentException("缩略图尺寸无效");
        byte[] bytes = decodeInput(base64);
        ImageInfo info = inspect(bytes);
        if (info.animated) return null;
        Bitmap bitmap = decodeBitmap(bytes, size);
        try {
            return encode(bitmap, webpFormat(), 86);
        } finally {
            bitmap.recycle();
        }
    }

    @V8Function(name = "prepareModelImage")
    public String prepareModelImage(String base64, int maxEdge, int maxBytes, boolean allowMontage)
            throws IOException, JSONException {
        if (maxEdge <= 0 || maxEdge > MAX_EDGE || maxBytes <= 0 || maxBytes > MAX_INPUT_BYTES) {
            throw new IllegalArgumentException("模型图片尺寸或字节上限无效");
        }
        byte[] bytes = decodeInput(base64);
        ImageInfo info = inspect(bytes);
        Bitmap bitmap;
        boolean montage = info.animated && allowMontage;
        if (montage) {
            bitmap = gifMontage(bytes, info, maxEdge);
            if (bitmap == null) {
                montage = false;
                bitmap = decodeBitmap(bytes, maxEdge);
            }
        } else {
            bitmap = decodeBitmap(bytes, maxEdge);
        }
        try {
            EncodedImage result = encodeWithinLimit(bitmap, maxBytes);
            return new JSONObject().put("base64", Base64.encodeToString(result.bytes, Base64.NO_WRAP))
                    .put("width", result.width).put("height", result.height).put("montage", montage).toString();
        } finally {
            bitmap.recycle();
        }
    }

    @V8Function(name = "extractStickerFrames")
    public String extractStickerFrames(String base64) throws IOException, JSONException {
        byte[] bytes = decodeInput(base64);
        ImageInfo info = inspect(bytes);
        JSONArray frames = new JSONArray();
        if (!info.animated) {
            frames.put(new JSONObject().put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP)));
            return frames.toString();
        }
        Bitmap first = decodeBitmap(bytes, MAX_EDGE);
        Bitmap middle = null;
        try {
            middle = gifMiddleFrame(bytes, info, MAX_EDGE);
            frames.put(new JSONObject().put("base64", encode(first, Bitmap.CompressFormat.PNG, 100)));
            if (middle != null) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                if (!middle.compress(Bitmap.CompressFormat.PNG, 100, output)) throw new IOException("表情帧编码失败");
                frames.put(new JSONObject().put("base64", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)));
            }
            return frames.toString();
        } finally {
            if (middle != null) middle.recycle();
            first.recycle();
        }
    }

    private static boolean mediaBlackFrame(Bitmap bitmap) {
        for (int y = 0; y < bitmap.getHeight(); y++) {
            for (int x = 0; x < bitmap.getWidth(); x++) {
                int color = bitmap.getPixel(x, y);
                if ((color >>> 24) < 250 || (color >> 16 & 255) > 2
                        || (color >> 8 & 255) > 2 || (color & 255) > 2) return false;
            }
        }
        return true;
    }

    private static byte[] decodeInput(String value) throws IOException {
        if (value == null || value.isEmpty() || value.length() > ((MAX_INPUT_BYTES + 2L) / 3L) * 4L) {
            throw new IOException("图片内容为空或超过 64 MB");
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(value, Base64.NO_WRAP);
        } catch (IllegalArgumentException invalid) {
            throw new IOException("图片 Base64 编码无效", invalid);
        }
        if (bytes.length == 0 || bytes.length > MAX_INPUT_BYTES) {
            throw new IOException("图片 Base64 编码无效或超过 64 MB");
        }
        return bytes;
    }

    private static ImageInfo inspect(byte[] bytes) throws IOException {
        int frames = frameCount(bytes);
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new ImageInputException("invalid");
        if ((long) options.outWidth * options.outHeight > MAX_PIXELS) throw new ImageInputException("pixels");
        int orientation = orientation(bytes);
        boolean rotate = orientation >= ExifInterface.ORIENTATION_TRANSPOSE
                && orientation <= ExifInterface.ORIENTATION_ROTATE_270;
        int width = rotate ? options.outHeight : options.outWidth;
        int height = rotate ? options.outWidth : options.outHeight;
        return new ImageInfo(width, height, frames > 1, Math.max(1, frames));
    }

    private static int orientation(byte[] bytes) {
        if (!isJpeg(bytes)) return ExifInterface.ORIENTATION_NORMAL;
        try {
            return new ExifInterface(new ByteArrayInputStream(bytes)).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        } catch (IOException ignored) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    private static Bitmap decodeBitmap(byte[] bytes, int maxEdge) throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0
                || (long) bounds.outWidth * bounds.outHeight > MAX_PIXELS) {
            throw new IOException("系统无法解码这张图片");
        }
        int sample = 1;
        while (Math.max(bounds.outWidth / (sample * 2), bounds.outHeight / (sample * 2)) >= maxEdge
                || (long) (bounds.outWidth / sample) * (bounds.outHeight / sample) > MAX_BITMAP_PIXELS) {
            sample *= 2;
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sample;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (decoded == null) throw new ImageInputException("invalid");
        try {
            Bitmap oriented = orient(decoded, orientation(bytes));
            Bitmap scaled = scaleDown(oriented, maxEdge);
            if (oriented != decoded && oriented != scaled) oriented.recycle();
            if (decoded != oriented && decoded != scaled) decoded.recycle();
            return scaled;
        } catch (RuntimeException | Error failure) {
            decoded.recycle();
            throw failure;
        }
    }

    private static Bitmap orient(Bitmap source, int orientation) {
        Matrix matrix = new Matrix();
        switch (orientation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: matrix.setScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_180: matrix.setRotate(180); break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL: matrix.setScale(1, -1); break;
            case ExifInterface.ORIENTATION_TRANSPOSE: matrix.setRotate(90); matrix.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_90: matrix.setRotate(90); break;
            case ExifInterface.ORIENTATION_TRANSVERSE: matrix.setRotate(270); matrix.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_270: matrix.setRotate(270); break;
            default: return source;
        }
        return Bitmap.createBitmap(source, 0, 0, source.getWidth(), source.getHeight(), matrix, true);
    }

    private static Bitmap scaleDown(Bitmap source, int maxEdge) {
        int edge = Math.max(source.getWidth(), source.getHeight());
        if (edge <= maxEdge) return source;
        float scale = (float) maxEdge / edge;
        Bitmap resized = Bitmap.createScaledBitmap(source,
                Math.max(1, Math.round(source.getWidth() * scale)),
                Math.max(1, Math.round(source.getHeight() * scale)), true);
        if (resized != source) source.recycle();
        return resized;
    }

    private static String encode(Bitmap bitmap, Bitmap.CompressFormat format, int quality) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        if (!bitmap.compress(format, quality, output)) throw new IOException("图片编码失败");
        return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
    }

    private static EncodedImage encodeWithinLimit(Bitmap original, int maxBytes) throws IOException {
        Bitmap working = original;
        while (true) {
            Bitmap.CompressFormat format = original.hasAlpha()
                    ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG;
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!working.compress(format, 85, output)) throw new IOException("模型图片编码失败");
            byte[] encoded = output.toByteArray();
            if (encoded.length <= maxBytes) {
                EncodedImage result = new EncodedImage(encoded, working.getWidth(), working.getHeight());
                if (working != original) working.recycle();
                return result;
            }
            if (working.getWidth() == 1 && working.getHeight() == 1) {
                if (working != original) working.recycle();
                throw new IOException("模型图片无法缩小到指定字节上限");
            }
            float scale = Math.min(0.85f, (float) (Math.sqrt((double) maxBytes / encoded.length) * 0.95));
            int width = Math.max(1, (int) (working.getWidth() * scale));
            int height = Math.max(1, (int) (working.getHeight() * scale));
            Bitmap resized = Bitmap.createScaledBitmap(working, width, height, true);
            if (working != original && working != resized) working.recycle();
            working = resized;
        }
    }

    private static Bitmap.CompressFormat webpFormat() {
        return Build.VERSION.SDK_INT >= 30
                ? Bitmap.CompressFormat.valueOf("WEBP_LOSSY") : Bitmap.CompressFormat.WEBP;
    }

    private static Bitmap gifMontage(byte[] bytes, ImageInfo info, int maxEdge) {
        if (!isGif(bytes) || info.pages < 2) return null;
        Movie movie = Movie.decodeByteArray(bytes, 0, bytes.length);
        if (movie == null || movie.width() <= 0 || movie.height() <= 0
                || (long) movie.width() * movie.height() > MAX_BITMAP_PIXELS) return null;
        int cellEdge = Math.min(MAX_MONTAGE_CELL_EDGE, Math.max(1, maxEdge / 3));
        float scale = Math.min(1f, (float) cellEdge / Math.max(movie.width(), movie.height()));
        int width = Math.max(1, Math.round(movie.width() * scale));
        int height = Math.max(1, Math.round(movie.height() * scale));
        int count = Math.min(MAX_MONTAGE_FRAMES, info.pages);
        Bitmap montage = Bitmap.createBitmap(width * 3, height * 3, Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(montage);
            canvas.drawColor(Color.WHITE);
            Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG | Paint.DITHER_FLAG);
            int duration = Math.max(0, movie.duration());
            for (int index = 0; index < count; index++) {
                int frame = count == 1 ? 0 : Math.round(index * (info.pages - 1f) / (count - 1));
                int time = duration <= 1 ? 0 : Math.min(duration - 1, Math.round(frame * (duration - 1f) / Math.max(1, info.pages - 1)));
                movie.setTime(time);
                Bitmap cell = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                try {
                    Canvas cellCanvas = new Canvas(cell);
                    cellCanvas.drawColor(Color.TRANSPARENT);
                    cellCanvas.scale((float) width / movie.width(), (float) height / movie.height());
                    movie.draw(cellCanvas, 0, 0);
                    canvas.drawBitmap(cell, index % 3 * width, index / 3 * height, paint);
                } finally {
                    cell.recycle();
                }
            }
            montage.setHasAlpha(false);
            return montage;
        } catch (RuntimeException error) {
            montage.recycle();
            throw error;
        }
    }

    private static Bitmap gifMiddleFrame(byte[] bytes, ImageInfo info, int maxEdge) {
        if (!isGif(bytes) || info.pages < 2) return null;
        Movie movie = Movie.decodeByteArray(bytes, 0, bytes.length);
        if (movie == null || movie.width() <= 0 || movie.height() <= 0
                || (long) movie.width() * movie.height() > MAX_BITMAP_PIXELS) return null;
        int time = movie.duration() <= 1 ? 0 : movie.duration() / 2;
        movie.setTime(time);
        int width = Math.max(1, movie.width()), height = Math.max(1, movie.height());
        float scale = Math.min(1f, (float) maxEdge / Math.max(width, height));
        Bitmap frame = Bitmap.createBitmap(Math.max(1, Math.round(width * scale)),
                Math.max(1, Math.round(height * scale)), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(frame);
        canvas.scale((float) frame.getWidth() / width, (float) frame.getHeight() / height);
        movie.draw(canvas, 0, 0);
        return frame;
    }

    private static int frameCount(byte[] bytes) {
        if (isGif(bytes)) return gifFrameCount(bytes);
        if (isWebp(bytes)) return webpFrameCount(bytes);
        return 1;
    }

    private static int gifFrameCount(byte[] bytes) {
        int at = 13;
        if (bytes.length < at) return 1;
        int flags = bytes[10] & 255;
        if ((flags & 0x80) != 0) at += 3 * (1 << ((flags & 7) + 1));
        int frames = 0;
        while (at < bytes.length) {
            int marker = bytes[at++] & 255;
            if (marker == 0x3B) break;
            if (marker == 0x21) {
                if (at >= bytes.length) break;
                at++;
                at = skipGifBlocks(bytes, at);
                if (at < 0) break;
            } else if (marker == 0x2C) {
                if (at + 9 > bytes.length) break;
                int descriptorFlags = bytes[at + 8] & 255;
                at += 9;
                if ((descriptorFlags & 0x80) != 0) at += 3 * (1 << ((descriptorFlags & 7) + 1));
                if (at >= bytes.length) break;
                at = skipGifBlocks(bytes, at + 1);
                if (at < 0) break;
                frames++;
            } else {
                break;
            }
        }
        return Math.max(1, frames);
    }

    private static int skipGifBlocks(byte[] bytes, int at) {
        while (at < bytes.length) {
            int length = bytes[at++] & 255;
            if (length == 0) return at;
            if (at + length > bytes.length) return -1;
            at += length;
        }
        return -1;
    }

    private static int webpFrameCount(byte[] bytes) {
        if (bytes.length < 12) return 1;
        int frames = 0;
        for (int at = 12; at + 8 <= bytes.length;) {
            int size = littleInt(bytes, at + 4);
            if (size < 0 || (long) at + 8 + size > bytes.length) break;
            if (bytes[at] == 'A' && bytes[at + 1] == 'N' && bytes[at + 2] == 'M' && bytes[at + 3] == 'F') {
                frames++;
            }
            at += 8 + size + (size & 1);
        }
        return Math.max(1, frames);
    }

    private static int littleInt(byte[] bytes, int at) {
        return (bytes[at] & 255) | ((bytes[at + 1] & 255) << 8)
                | ((bytes[at + 2] & 255) << 16) | (bytes[at + 3] << 24);
    }

    private static boolean isGif(byte[] bytes) {
        return bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F'
                && bytes[3] == '8' && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a';
    }

    private static boolean isWebp(byte[] bytes) {
        return bytes.length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P';
    }

    private static boolean isJpeg(byte[] bytes) {
        return bytes.length >= 2 && (bytes[0] & 255) == 0xFF && (bytes[1] & 255) == 0xD8;
    }

    private static final class ImageInfo {
        final int width, height, pages;
        final boolean animated;
        ImageInfo(int width, int height, boolean animated, int pages) {
            this.width = width; this.height = height; this.animated = animated; this.pages = pages;
        }
    }

    private static final class EncodedImage {
        final byte[] bytes;
        final int width, height;
        EncodedImage(byte[] bytes, int width, int height) {
            this.bytes = bytes; this.width = width; this.height = height;
        }
    }
}
