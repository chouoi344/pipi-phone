// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.AlertDialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Window;
import android.widget.Button;
import android.widget.LinearLayout;

/** The same rounded buttons and card surface as the built-in connection form. */
final class NativeDialogStyle {
    static final int GREEN = Color.rgb(7,193,96);
    static final int TEXT = Color.rgb(42,48,58);
    static final int SECONDARY = Color.rgb(238,242,247);

    static final int MOON_INK = Color.rgb(41,59,44);
    static final int MOON_MUTED = Color.rgb(65,75,59);
    static final int MOON_PRIMARY = Color.rgb(204,215,188);
    static final int MOON_SECONDARY = Color.rgb(227,230,216);
    static final int MOON_PAPER = Color.rgb(246,245,235);

    static boolean isMoon(Context context) {
        return "moon".equals(context.getSharedPreferences(AppMode.PREFS, Context.MODE_PRIVATE)
                .getString("native_skin","classic"));
    }

    private static int dp(Context context,int value) {
        return Math.round(context.getResources().getDisplayMetrics().density * value);
    }
    private static GradientDrawable rounded(Context context,int color,int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(context,radius));
        return drawable;
    }
    static Button styledButton(Context context,String label,int textColor,int fill) {
        Button button = new Button(context);
        button.setText(label);
        if (isMoon(context) && (fill==SECONDARY || fill==GREEN)) {
            style(button,MOON_INK,fill==GREEN?MOON_PRIMARY:MOON_SECONDARY);
        } else style(button,textColor,fill);
        return button;
    }
    private static void style(Button button,int textColor,int fill) {
        Context context=button.getContext();
        button.setTextSize(16);
        button.setTextColor(textColor);
        button.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        button.setAllCaps(false);
        button.setMinHeight(dp(context,48));
        button.setMinimumHeight(dp(context,48));
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setPadding(dp(context,12),dp(context,8),dp(context,12),dp(context,8));
        button.setStateListAnimator(null);
        int ripple=fill==GREEN?Color.argb(41,0,0,0):Color.argb(24,0,0,0);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple),rounded(context,fill,12),rounded(context,Color.WHITE,12)));
    }
    static void decorate(AlertDialog dialog) {
        Window window=dialog.getWindow();
        boolean moon=isMoon(dialog.getContext());
        if (window!=null && moon) {
            window.setBackgroundDrawable(new InsetDrawable(rounded(dialog.getContext(),MOON_PAPER,22),dp(dialog.getContext(),16)));
        } else if(window!=null)window.setBackgroundDrawable(new InsetDrawable(rounded(dialog.getContext(),Color.WHITE,22),dp(dialog.getContext(),16)));
        for(int id:new int[]{AlertDialog.BUTTON_NEGATIVE,AlertDialog.BUTTON_NEUTRAL,AlertDialog.BUTTON_POSITIVE}){
            Button button=dialog.getButton(id);
            if(button==null||button.getVisibility()!=android.view.View.VISIBLE)continue;
            boolean primary=id==AlertDialog.BUTTON_POSITIVE;
            if (moon) style(button,MOON_INK,primary?MOON_PRIMARY:MOON_SECONDARY);
            else style(button,primary?Color.WHITE:TEXT,primary?GREEN:SECONDARY);
            if(button.getLayoutParams() instanceof LinearLayout.LayoutParams){
                LinearLayout.LayoutParams params=(LinearLayout.LayoutParams)button.getLayoutParams();
                params.setMargins(dp(button.getContext(),5),dp(button.getContext(),2),dp(button.getContext(),5),dp(button.getContext(),2));
                button.setLayoutParams(params);
            }
        }
    }
    private NativeDialogStyle() {}
}
