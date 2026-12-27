# The page calls these by name through window.BotecoHost.
-keepclassmembers class io.github.veigapunk.botecopresidente.HostBridge {
    @android.webkit.JavascriptInterface <methods>;
}
