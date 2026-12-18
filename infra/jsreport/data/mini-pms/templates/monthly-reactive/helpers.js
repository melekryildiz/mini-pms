// jsreport'un kendi API'sine erişiyoruz.
const jsreport = require('jsreport-proxy')

// Ortak JavaScript dosyamızdaki helper fonksiyonlarını
// bu template içerisinde kullanılabilir hale getiriyoruz.
await jsreport.assets.registerHelpers(
    '/mini-pms/assets/common-helpers.js'
)