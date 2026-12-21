#!/usr/bin/env ruby
# Only run against the disposable Expo-prebuilt QA project after CocoaPods.
require 'xcodeproj'
require 'pathname'

project_path, swift_path = ARGV
abort 'usage: add-toque-demo-qa-target.rb project.xcodeproj path/to/SwiftFile.swift' unless project_path && swift_path
project_path = File.expand_path(project_path)
swift_path = File.expand_path(swift_path)
abort 'disposable iOS project and Swift test required' unless File.directory?(project_path) && File.file?(swift_path)
project = Xcodeproj::Project.open(project_path)
apps = project.targets.select { |t| t.product_type == 'com.apple.product-type.application' }
abort 'expected one application target' unless apps.size == 1
host = apps[0]
configs = host.build_configurations
abort 'host project is not the sandbox bundle' unless configs.all? { |c| c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] == 'com.implanta.toquecerto.qa' }
test_name = 'ToqueDemoAdsUITests'
abort 'QA test target already exists' if project.targets.any? { |t| t.name == test_name }
ios_version = configs.map { |c| c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] }.compact.first || '16.0'
test = project.new_target(:ui_test_bundle, test_name, :ios, ios_version)
test.add_dependency(host)
group = project.main_group.new_group(test_name)
test_file_in_project = Pathname.new(swift_path).relative_path_from(Pathname.new(File.dirname(project_path))).to_s
ref = group.new_file(test_file_in_project, :project)
test.source_build_phase.add_file_reference(ref)
test.build_configurations.each do |c|
  c.build_settings.merge!(
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.implanta.toquecerto.qa.uitests',
    'SWIFT_VERSION' => '5.0',
    'TEST_TARGET_NAME' => host.name,
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'CODE_SIGNING_ALLOWED' => 'NO',
    'ONLY_ACTIVE_ARCH' => 'YES',
    'SUPPORTED_PLATFORMS' => 'iphonesimulator'
  )
end
attrs = project.root_object.attributes
attrs['TargetAttributes'] ||= {}
attrs['TargetAttributes'][test.uuid] = {'TestTargetID' => host.uuid}
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(host, test, launch_target: true)
scheme.save_as(project_path, 'ToqueDemoSmoke', true)
