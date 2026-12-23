# Maintainer: Stepan Manookian <stepan@manookian.de>
pkgname=markinator
pkgver=0.1.10
pkgrel=1
pkgdesc="Markdown editor and reader for Omarchy"
arch=('x86_64')
url="https://github.com/smanookian/markinator"
license=('MIT')
depends=('webkit2gtk-4.1' 'gtk3' 'fontconfig')
makedepends=('cargo')
source=("$pkgname-$pkgver.tar.gz::$url/archive/v$pkgver.tar.gz")
sha256sums=('f294e1bbb1c1a8a236da793d3aaded09a4dbb75cef4204064f8f617599c1fafb')

build() {
  cd "$srcdir/$pkgname-$pkgver/src-tauri"
  cargo build --release --locked
}

package() {
  cd "$srcdir/$pkgname-$pkgver"
  install -Dm755 src-tauri/target/release/markinator "$pkgdir/usr/bin/markinator"
  install -Dm644 markinator.desktop "$pkgdir/usr/share/applications/markinator.desktop"
  install -Dm644 icons/markinator.svg "$pkgdir/usr/share/icons/hicolor/scalable/apps/markinator.svg"
  install -Dm644 LICENSE "$pkgdir/usr/share/licenses/markinator/LICENSE"
}
