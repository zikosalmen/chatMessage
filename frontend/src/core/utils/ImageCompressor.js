/**
 * ImageCompressor — Compression et redimensionnement d'images côté client.
 * =========================================================================
 * Optimise les photos prises par smartphone (4G / 5G / Wi-Fi) ou PC
 * avant envoi sur le relais Vercel Serverless Function (limite 4.5 Mo).
 * 
 * Réduit les photos de 5-15 Mo à ~150-300 Ko en 50 ms sans perte visible.
 */
export class ImageCompressor {
  /**
   * Compresse une image si nécessaire et retourne un Data URL optimisé.
   * @param {File|Blob} file - Fichier image original
   * @param {Object} [options]
   * @param {number} [options.maxDimension=1440] - Largeur/hauteur max en pixels
   * @param {number} [options.quality=0.82] - Qualité JPEG (0.0 à 1.0)
   * @returns {Promise<{ dataUrl: string, size: number, mimeType: string }>}
   */
  static async compressImage(file, options = {}) {
    const maxDimension = options.maxDimension || 1440;
    const quality = options.quality !== undefined ? options.quality : 0.82;

    // Si ce n'est pas une image traitable par Canvas (SVG, etc.)
    if (!file.type || !file.type.startsWith('image/') || file.type.includes('svg')) {
      const fallbackDataUrl = await this.fileToDataUrl(file);
      return {
        dataUrl: fallbackDataUrl,
        size: file.size,
        mimeType: file.type || 'application/octet-stream'
      };
    }

    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();

      img.onload = () => {
        URL.revokeObjectURL(objectUrl);

        let { width, height } = img;

        // Calcul des nouvelles dimensions tout en conservant le ratio
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          // Fallback si contexte non disponible
          this.fileToDataUrl(file).then(dataUrl => {
            resolve({ dataUrl, size: file.size, mimeType: file.type });
          });
          return;
        }

        // Lissage haute qualité Apple Style
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        // Export en JPEG optimisé
        const mimeType = 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        const approxSize = Math.round((dataUrl.length * 3) / 4);

        console.log(`%c📸 [COMPRESSION PHOTO] Original : ${Math.round(file.size / 1024)} Ko ➔ Compressé : ${Math.round(approxSize / 1024)} Ko (${width}x${height})`, 'color: #10b981; font-weight: bold;');

        resolve({
          dataUrl,
          size: approxSize,
          mimeType
        });
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        // Fallback en lecture brute
        this.fileToDataUrl(file).then(dataUrl => {
          resolve({ dataUrl, size: file.size, mimeType: file.type || 'image/jpeg' });
        });
      };

      img.src = objectUrl;
    });
  }

  /**
   * Convertit un fichier en Data URL standard (fallback ou fichiers non-images)
   */
  static fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  }
}
