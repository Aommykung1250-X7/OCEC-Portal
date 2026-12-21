const delays = [1000, 3000, 5000];

export async function retryUpload(operation, onProgress) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const transient = error instanceof TypeError || error.name === 'TimeoutError'
        || error.status === 408 || error.status === 429 || error.status >= 500;
      if (!transient || attempt === delays.length) throw error;
      onProgress?.({ percent: 0, retry: attempt + 1, waiting: true });
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
      onProgress?.({ percent: 0 });
    }
  }
}

// XHR exposes actual bytes sent. A full progress bar still needs the bucket's acknowledgement.
export function putWithProgress(grant, bytes, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fail = () => reject(Object.assign(new Error('อัปโหลดไฟล์ไม่สำเร็จ กรุณาเลือกไฟล์อีกครั้ง'), {
      status: xhr.status || 503,
    }));
    xhr.upload.onprogress = event => {
      onProgress?.({ percent: Math.min(99, Math.floor(event.loaded * 100 / bytes.byteLength)) });
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return fail();
      onProgress?.({ percent: 100 });
      resolve();
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = fail;
    xhr.open('PUT', grant.url);
    xhr.timeout = 120000;
    for (const [key, value] of Object.entries(grant.headers || {})) xhr.setRequestHeader(key, value);
    xhr.send(bytes);
  });
}
