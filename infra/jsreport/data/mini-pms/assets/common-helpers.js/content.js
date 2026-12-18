// Yüzdelik değerleri Türkçe formatta gösterir.
function formatPercentage(value) {
    // Hesaplanamayan değerleri kontrol ediyoruz.
    if (value === null || value === undefined || value === '') {
        return '—'
    }

    // String olarak gelen değeri sayıya dönüştürüyoruz.
    const number = Number(value)

    // Geçersiz sayıları kontrol ediyoruz.
    if (!Number.isFinite(number)) {
        return '—'
    }

    // Türkçe ondalık gösterim kullanıyoruz.
    return '%' + number.toLocaleString('tr-TR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })
}

// ISO formatındaki tarihi Türkçe gösterime dönüştürür.
function formatDate(value) {
    if (!value) {
        return '—'
    }

    const date = new Date(value)

    // Geçersiz tarih kontrolü
    if (Number.isNaN(date.getTime())) {
        return '—'
    }

    return date.toLocaleDateString('tr-TR', {
        timeZone: 'UTC'
    })
}

// Oran ve limite göre CSS sınıfı döndürür.
function getRatioClass(value, limit) {
    // Oran veya limit eksikse karşılaştırma yapamayız.
    if (
        value === null ||
        value === undefined ||
        value === '' ||
        limit === null ||
        limit === undefined ||
        limit === ''
    ) {
        return 'no-data'
    }

    const ratio = Number(value)
    const threshold = Number(limit)

    if (!Number.isFinite(ratio) || !Number.isFinite(threshold)) {
        return 'no-data'
    }

    // Limit aşılmışsa kırmızı, aşılmamışsa yeşil.
    return ratio > threshold ? 'exceeded' : 'normal'
}