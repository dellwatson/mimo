#import <Foundation/Foundation.h>
#include "bindings/bindings.h"

// Sources/app/MomoWave.swift: Distortion waves for the web app.
@protocol MomoWaveInstall
+ (void)install;
@end

int main(int argc, char * argv[]) {
	Class<MomoWaveInstall> wave = (Class<MomoWaveInstall>)NSClassFromString(@"MomoWave");
	[wave install];
	ffi::start_app();
	return 0;
}
