// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.Activity;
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
        style(button,textColor,fill);
        return button;
    }
    private static void style(Button button,int textColor,int fill) {
        Context context=button.getContext();
        button.setTextSize(15.5f);
        button.setTextColor(textColor);
        button.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        button.setAllCaps(false);
        button.setMinHeight(dp(context,48));
        button.setMinimumHeight(dp(context,48));
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setPadding(dp(context,12),dp(context,8),dp(context,12),dp(context,8));
        button.setStateListAnimator(null);
        int ripple=fill==GREEN?Color.argb(46,0,0,0):Color.argb(24,0,0,0);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple),rounded(context,fill,12),rounded(context,Color.WHITE,12)));
    }
    static void decorate(AlertDialog dialog) {
        Window window=dialog.getWindow();
        if(window!=null)window.setBackgroundDrawable(new InsetDrawable(rounded(dialog.getContext(),Color.WHITE,22),dp(dialog.getContext(),16)));
        for(int id:new int[]{AlertDialog.BUTTON_NEGATIVE,AlertDialog.BUTTON_NEUTRAL,AlertDialog.BUTTON_POSITIVE}){
            Button button=dialog.getButton(id);
            if(button==null||button.getVisibility()!=android.view.View.VISIBLE)continue;
            boolean primary=id==AlertDialog.BUTTON_POSITIVE;
            style(button,primary?Color.WHITE:TEXT,primary?GREEN:SECONDARY);
            if(button.getLayoutParams() instanceof LinearLayout.LayoutParams){
                LinearLayout.LayoutParams params=(LinearLayout.LayoutParams)button.getLayoutParams();
                params.setMargins(dp(button.getContext(),3),dp(button.getContext(),2),dp(button.getContext(),3),dp(button.getContext(),2));
                button.setLayoutParams(params);
            }
        }
    }
    static void addNotificationStatus(Activity activity,LinearLayout parent,String transport) {
        Button status=styledButton(activity,"通知连接状态",TEXT,SECONDARY);
        parent.addView(status);
        status.setOnClickListener(view->{
            AlertDialog dialog=new AlertDialog.Builder(activity).setTitle("通知连接状态")
                .setMessage(transport+"\n\n"+PhoneNotifications.status(activity)).setPositiveButton("完成",null).create();
            dialog.setOnShowListener(ignored->decorate(dialog));
            dialog.show();
        });
    }
    private NativeDialogStyle() {}
}
