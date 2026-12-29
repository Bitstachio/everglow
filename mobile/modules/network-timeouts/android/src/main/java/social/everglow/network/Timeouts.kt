package social.everglow.network

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

private const val CONNECT_SECONDS = 15L

/** How long nothing at all may arrive. A slow download goes on for as long as bytes keep coming. */
private const val SILENCE_SECONDS = 20L

/**
 * React Native's client waits forever. On a network that takes a request and
 * never answers, five pictures then hold every place a server has
 * (`maxRequestsPerHost`), and no other picture from there loads.
 *
 * What sends something keeps no limit here, since the silence would count while
 * the phone is still sending: a cover on a slow network. Those have their own
 * limits in JavaScript.
 */
internal fun OkHttpClient.Builder.withTimeouts(): OkHttpClient.Builder =
  connectTimeout(CONNECT_SECONDS, TimeUnit.SECONDS)
    .readTimeout(SILENCE_SECONDS, TimeUnit.SECONDS)
    .addInterceptor { chain ->
      val request = chain.request()
      if (request.body == null) chain.proceed(request)
      else chain.withReadTimeout(0, TimeUnit.SECONDS).proceed(request)
    }
