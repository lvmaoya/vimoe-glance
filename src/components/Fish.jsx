/**
 * 加载态：一条只用明暗表现的鱼横穿而过，身子与尾巴透明度错开，像在摆尾。
 * 全程单色，不用强调色、不转圈。
 */
export function Fish() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <svg viewBox="0 0 38 14" width="38" height="14" aria-hidden="true">
        <g className="dg-fish">
          <path className="dg-fish-body" d="M4 7c4-4 12-4 16 0-4 4-12 4-16 0Z" />
          <path className="dg-fish-tail" d="M20 7l8-5v10l-8-5Z" />
        </g>
      </svg>
    </div>
  );
}
