package ie.flesheatingbug.accounts;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.util.Log;

import java.util.Calendar;

/** Periodic background work: reminders (8:00-21:00) and a daily update check. */
public class ReminderJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try {
                int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
                if (hour >= 8 && hour < 21) Notify.checkReminders(this);
            } catch (Throwable e) {
                Log.w("AccountsApp", "reminder check failed", e);
            }
            try {
                Updater.backgroundCheck(this);
            } catch (Throwable e) {
                Log.w("AccountsApp", "update check failed", e);
            }
            jobFinished(params, false);
        }, "accounts-job").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
