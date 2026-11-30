package cam.mimo.mobile

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Test builds (src/release/res/values/mimo.xml: mimo_test_build) can be inspected over USB with chrome://inspect.
    val testBuild = resources.getIdentifier("mimo_test_build", "bool", packageName)
    if (testBuild != 0 && resources.getBoolean(testBuild)) WebView.setWebContentsDebuggingEnabled(true)
    super.onCreate(savedInstanceState)
    // The Android web view gives the page no safe-area values (env(safe-area-inset-*) is 0), so the page
    // would draw under the status bar, the navigation buttons and the keyboard. Keep the page inside them.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
