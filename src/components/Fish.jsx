/**
 * 加载态：一条只用明暗表现的鱼横穿而过，身子与尾巴的透明度错开，像在摆尾。
 * 全程单色（#8b949e），不用强调色、不转圈、不放占位条。
 * 居中靠 absolute inset-0 + flex，面板拉伸后仍然居中。
 */
export function Fish() {
  return (
    <div className="dg-fish-layer">
      <svg className="dg-fish" viewBox="0 0 46 18" width="46" height="18" aria-hidden="true">
        {/* 身体：一枚略成梭形的椭圆 */}
        <ellipse className="dg-fish-body" cx="19" cy="9" rx="11" ry="6" />
        {/* 尾巴：贴着身体右端，单独一层透明度，甩起来才有摆动感 */}
        <path className="dg-fish-tail" d="M29 9 42 2.5c1.3 3.5 1.3 9.5 0 13L29 9Z" />
        {/* 眼睛挖掉一点，有了方向就不像随机色块 */}
        <circle className="dg-fish-eye" cx="12.6" cy="7.2" r="1.2" />
      </svg>
    </div>
  );
}
