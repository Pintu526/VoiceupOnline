VOICEUP ENGINE - HOMEPAGE: OWN THE PLATFORM, LICENSE THE MARKETPLACES

OPEN
Double-click index.html. No installation, server or internet connection is needed.
If you use the ZIP, extract it completely first. Keep index.html beside the assets folder.

REVIEW
- Edition menu: "By time of day" follows the visitor's clock (00:00-08:00, 08:00-16:00, 16:00-24:00). Choose 1, 2 or 3 to review an edition at any hour.
- Businesses: tabs, arrows, dots, swipe, or the arrow keys on the tabs.
- Music is off until you switch it on. Each business and edition has its own piece.

FILES
index.html, style.css, app.js   page, design and behaviour
data.js                         demonstration listings in three languages
ui.js                           interface text in three languages
config.js                       owner settings
voiceup-audio.js, cues.js       sound player and subtitles
assets/                         photos, fonts, music and narration
evidence/                       screenshots and test results
PHOTO-INVENTORY.md              how to replace any image with a real photograph
ASSET-PROVENANCE.md             sources and licences; keep the audio credits when publishing

THE SAAS STORY
- saas-data.js holds it: headlines for all 15 editions, sample marketplaces, map, plans, simulator and capability text.
- The five seats above each industry are Create it, SaaS owner, Marketplace owner, Seller and Buyer.
- "Built and tested" in the capability list means verified on a local test database, not yet deployed. Change a status in saas-data.js only when it is true.

INTEGRATION
Served by VoiceUp at /engine from public/engine-home. src/engine/home/mount.ts loads it and supplies createUrl and the links.
Cart, licensing and quotation on this page are demonstrations and send nothing. "Create your SaaS business" opens the real console.
