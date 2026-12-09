# Instagram / Facebook public recipe import

2026-12-09: user authorized release to production, with no paid services.

Public Instagram `/reel/`, `/p/`, `/tv/` URLs and Facebook reel/video URLs are accepted. Facebook `/share/r/` URLs may follow one explicitly validated redirect to a Facebook reel. No cookies, login bypass, private APIs, oEmbed analysis, or third-party download service is used.

The server reads public Open Graph metadata only if the canonical URL identifies the requested post. Facebook titles may contain a longer caption than its description, so the longer field is used. Captions can be truncated; the review screen warns about this. If an explicit MP4 URL is provided, only HTTPS Meta CDN hosts are allowed. The video is fetched anonymously, checked for MP4 content, and limited to the remaining 6 MB attachment budget. HTML is capped at 2 MB. Requests time out after 12 seconds. Arbitrary redirects are prohibited. Media URLs and video files are not persisted.

The review screen distinguishes video extraction, caption-only extraction, and user-supplied material. Inaccessible posts without supplied material stop before Gemini is called. Such failures do not consume the successful-analysis allowance. Google quotas remain unchanged and no paid fallback exists.

Validation: automated tests cover URL restrictions, mismatched canonical posts, login pages, HTML/video size limits, MP4 validation, anonymous requests, blocked retrieval, explicit limitations, provider inputs and failure settlement. The supplied public Facebook reel for tea panna cotta returned a caption containing ingredients and three steps from this development machine; no video URL was available. Real Instagram video extraction and end-to-end Gemini processing remain unverified until live checks pass. Availability can differ between the development machine and Supabase.
