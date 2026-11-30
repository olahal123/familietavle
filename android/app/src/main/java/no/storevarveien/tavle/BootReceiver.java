package no.storevarveien.tavle;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Prøver å åpne tavla når enheten starter. Som standard-startskjerm skjer det uansett. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            Intent i = new Intent(context, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(i);
        } catch (Exception ignored) {
            // Android kan blokkere oppstart fra bakgrunnen; da tar startskjerm-valget over.
        }
    }
}
