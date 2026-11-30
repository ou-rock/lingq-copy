"""Download the two public product screenshots used by this direction."""
import sys
from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen
from PIL import Image

sources = {
    'khan': 'https://support.khanacademy.org/hc/article_attachments/26236154712461',
    'duo': 'https://storage.ghost.io/c/7a/33/7a33d0f4-927d-4fe8-a6bf-96131b5e76d4/content/images/2025/12/EN_Reverse-Tap.png',
}
key = sys.argv[1]
request = Request(sources[key], headers={'User-Agent': 'Mozilla/5.0'})
with urlopen(request, timeout=18) as response:
    img = Image.open(BytesIO(response.read())).convert('RGB')
img.thumbnail((780, 560))
img.save(Path(__file__).with_name(f'B-reference-{key}.jpg'), quality=86)
print(key, img.size)
