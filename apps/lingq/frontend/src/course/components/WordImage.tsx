import { SceneNode } from './SceneNode';
import type { WordImage } from '../shared/word-images';
import { publicAsset } from '../api/api';

interface PhotoProps {
  image: WordImage;
  label: string;
  onFailure: (src: string) => void;
}

export function WordPhoto({ image, label, onFailure }: PhotoProps) {
  return <img className="word-photo" src={publicAsset('word-images/' + image.src, '/word-images/' + image.src)} alt={label}
    width={320} height={240} onError={() => onFailure(image.src)} />;
}

export function WordScene({ image, scene, small, concealed, onFailure }: {
  image?: WordImage;
  scene?: string;
  small?: boolean;
  concealed?: boolean;
  onFailure: PhotoProps['onFailure'];
}) {
  if (!image) return <SceneNode scene={scene} small={small} />;
  return <div className={`scene photo-scene${small ? ' small' : ''}`}>
    <WordPhoto image={image} label={concealed ? '词卡图片' : image.alt || '场景图片'} onFailure={onFailure} />
  </div>;
}

export function PhotoCredits({ images }: { images: (WordImage | undefined)[] }) {
  const photos = images.filter((photo): photo is WordImage => !!photo);
  if (!photos.length) return null;
  return (
    <details className="photo-credits">
      <summary>图片署名</summary>
      <ul>{photos.map(photo => <li key={photo.id}>
        <a href={photo.sourcePage} target="_blank" rel="noreferrer">{photo.title || photo.source}</a>
        {' · '}{photo.creator}{' · '}
        <a href={photo.licenseUrl} target="_blank" rel="noreferrer">
          {[photo.license, photo.licenseVersion].filter(Boolean).join(' ')}
        </a>
        {' · 已裁切为词卡'}
        {photo.attribution && photo.attribution !== photo.creator && <> · {photo.attribution}</>}
      </li>)}</ul>
    </details>
  );
}
